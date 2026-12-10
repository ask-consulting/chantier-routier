'use client';

import { useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { DAO_IMPORT_ERRORS, DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS, Permission, type DaoImportStatus, type IDaoImport, type IDaoImportFile, type IDaoImportSummary } from '@chantia/shared';
import { usePermissionEverywhere } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Badge, Button, Card, CardBody, CardHeader, CardTitle, EmptyState, Skeleton, Table, TD, TH, THead, TRow, type Tone } from '@/shared/ui';
import { useDaoImport, useDaoImports, useReadDaoImportAgain, useUploadDaoImport } from '../api/dao-imports.queries';
import { checkDaoFiles } from '../model/dao-files';

/** A draft's id, as the API writes it: anything else in the address opens the list. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The company's space full: the files' own refusal, a 409 on `file` (as for any file sent). */
const STORAGE_FULL = 'form.errors.storageQuotaExceeded';

/** Another upload of the company under way: 429, whatever its code (docs/29). Said as a key of its own. */
const BUSY = 'busy';

/** The words of a refusal the screen knows; any other said generically. */
const REFUSALS = new Set<string>(Object.values(DAO_IMPORT_ERRORS));
const FAILURES = new Set<string>(Object.values(DAO_IMPORT_FAILURES));

const TONE: Record<DaoImportStatus, Tone> = { reading: 'info', ready: 'success', failed: 'danger' };

/** Who may send a tender, and read it again: the draft makes a worksite (docs/29, provisional). */
function useCanUpload(): boolean {
  const contract = usePermissionEverywhere(Permission.CONTRACT_MANAGE);
  const worksite = usePermissionEverywhere(Permission.WORKSITE_MANAGE);
  return contract && worksite;
}

/**
 * « Lire un DAO » (docs/28, screen 0; docs/29): the tender sent, read in the
 * background, and the drafts left to take up again. One draft in
 * `?draft=<id>`, so that the browser's back goes back to the list.
 */
export function DaoImportsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const asked = params.get('draft');
  const draft = asked && ID.test(asked) ? asked : null;
  const open = (id: string) => router.push(`${pathname}?${new URLSearchParams({ draft: id }).toString()}`);
  return draft ? <Draft id={draft} onBack={() => router.push(pathname)} /> : <Drafts onOpen={open} />;
}

function Drafts({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useTranslations('daoImports');
  const canUpload = useCanUpload();
  const drafts = useDaoImports();
  return (
    <section className="flex flex-col gap-section">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-fg-muted">{t('intro')}</p>
      </header>
      {canUpload && <Upload onSent={onOpen} />}
      <Card>
        <CardHeader>
          <CardTitle>{t('list.title')}</CardTitle>
        </CardHeader>
        <CardBody>
          {drafts.isPending ? (
            <Skeleton className="h-24" />
          ) : drafts.isError ? (
            <Alert tone="danger">{t('loadError')}</Alert>
          ) : drafts.data.length === 0 ? (
            <EmptyState title={t('list.empty')} description={t('list.emptyHint')} />
          ) : (
            <DraftTable drafts={drafts.data} onOpen={onOpen} />
          )}
        </CardBody>
      </Card>
    </section>
  );
}

function DraftTable({ drafts, onOpen }: { drafts: readonly IDaoImportSummary[]; onOpen: (id: string) => void }) {
  const t = useTranslations('daoImports');
  const locale = useLocale() as Locale;
  return (
    <Table>
      <THead>
        <tr>
          <TH>{t('list.date')}</TH>
          <TH>{t('list.files')}</TH>
          <TH>{t('list.by')}</TH>
          <TH>{t('list.status')}</TH>
          <TH numeric>{t('list.items')}</TH>
        </tr>
      </THead>
      <tbody>
        {drafts.map((draft) => (
          <TRow key={draft.id}>
            <TD>
              <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => onOpen(draft.id)}>
                {formatDate(draft.createdAt, locale)}
              </button>
            </TD>
            <TD>
              <FileNames files={draft.files} />
            </TD>
            <TD>
              <bdi>{draft.createdBy.name}</bdi>
            </TD>
            <TD>
              <Badge tone={TONE[draft.status]} dot>
                {t(`status.${draft.status}`)}
              </Badge>
            </TD>
            <TD numeric>{draft.itemCount ?? '—'}</TD>
          </TRow>
        ))}
      </tbody>
    </Table>
  );
}

/** Names from the files sent: text only, each isolated — an Arabic one never turns the list round. */
function FileNames({ files }: { files: readonly IDaoImportFile[] }) {
  return (
    <ul className="flex flex-col">
      {files.map((file) => (
        <li key={file.id} className="break-all">
          <bdi>{file.originalName}</bdi>
        </li>
      ))}
    </ul>
  );
}

function Upload({ onSent }: { onSent: (id: string) => void }) {
  const t = useTranslations('daoImports');
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const upload = useUploadDaoImport(setProgress);
  const codes = upload.error instanceof ApiError ? (upload.error.fields ?? []).map((field) => field.code) : [];
  const busy = upload.error instanceof ApiError && upload.error.status === 429;
  const apiRefusal = busy ? BUSY : codes.includes(STORAGE_FULL) ? STORAGE_FULL : codes.find((code) => REFUSALS.has(code));
  const refusal = refused ?? (upload.isError ? (apiRefusal ?? 'other') : null);

  const choose = (chosen: File[]) => {
    upload.reset();
    setFiles(chosen);
    const check = checkDaoFiles(chosen);
    setRefused('refused' in check ? check.refused : null);
  };

  const send = () => {
    const check = checkDaoFiles(files);
    if ('refused' in check) {
      setRefused(check.refused);
      return;
    }
    setProgress(0);
    upload.mutate(check.files, { onSuccess: (draft) => onSent(draft.id) });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('upload.title')}</CardTitle>
      </CardHeader>
      <CardBody className="flex flex-col gap-stack">
        <p className="text-sm text-fg-muted">{t('upload.hint')}</p>
        <div className="flex flex-wrap items-center gap-stack">
          <Button variant="secondary" disabled={upload.isPending} onClick={() => input.current?.click()}>
            {files.length > 0 ? t('upload.chooseAgain') : t('upload.choose')}
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            className="sr-only"
            aria-label={t('upload.choose')}
            accept=".pdf,application/pdf,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => {
              choose([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
        </div>
        {files.length > 0 && (
          <ul className="flex flex-col text-sm">
            {files.map((file, index) => (
              <li key={`${file.name}-${index}`} className="break-all">
                <bdi>{file.name}</bdi>
              </li>
            ))}
          </ul>
        )}
        {refusal && (
          <Alert tone="danger">
            {refusal === BUSY ? t('errors.busy') : refusal === STORAGE_FULL ? t('errors.storageFull') : REFUSALS.has(refusal) ? t(`errors.${refusal.split('.').pop()}`) : t('errors.other')}
          </Alert>
        )}
        {upload.isPending && (
          <p role="status" className="text-sm text-fg-muted">
            {t('upload.sending', { percent: Math.round(progress * 100) })}
          </p>
        )}
        <div>
          <Button variant="primary" loading={upload.isPending} disabled={files.length === 0 || refused !== null} onClick={send}>
            {t('upload.send')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

/** Why « Relire » was refused, as the screen says it: read again too often, too fast, or no longer failed. */
function readAgainRefusal(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'errors.readAgainOther';
  }
  if (error.status === 429) {
    return 'errors.readAgainTooFast';
  }
  if (error.status === 409) {
    return (error.fields ?? []).some((field) => field.code === DAO_IMPORT_ERRORS.readAgainSpent) ? 'errors.readAgainSpent' : 'errors.notFailed';
  }
  return 'errors.readAgainOther';
}

function Draft({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useTranslations('daoImports');
  const locale = useLocale() as Locale;
  const canUpload = useCanUpload();
  const draft = useDaoImport(id);
  const again = useReadDaoImportAgain();
  const back = (
    <Button variant="ghost" onClick={onBack}>
      {t('back')}
    </Button>
  );
  if (draft.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (draft.isError) {
    return (
      <section className="flex flex-col gap-stack">
        <div>{back}</div>
        <EmptyState title={t('notFound')} />
      </section>
    );
  }
  const data: IDaoImport = draft.data;
  return (
    <section className="flex flex-col gap-section">
      <div>{back}</div>
      <header className="flex flex-wrap items-baseline gap-stack">
        <h1 className="text-2xl font-semibold tracking-tight">{t('draftTitle', { date: formatDate(data.createdAt, locale) })}</h1>
        <Badge tone={TONE[data.status]} dot>
          {t(`status.${data.status}`)}
        </Badge>
      </header>
      <Card>
        <CardBody className="flex flex-col gap-stack">
          {data.status === 'reading' && (
            <p role="status" className="text-sm">
              {t('reading')}
            </p>
          )}
          {data.status === 'ready' && <Alert tone="success">{t('ready', { count: data.proposal?.items.length ?? 0 })}</Alert>}
          {data.status === 'failed' && (
            <>
              {/* A key the screen knows, never a word from the provider. */}
              <Alert tone="danger">{data.failure && FAILURES.has(data.failure) ? t(`failures.${data.failure.split('.').pop()}`) : t('failures.other')}</Alert>
              {/* Without the assistant, reading again fails the same: the words say to send it with its Excel. */}
              {canUpload && data.failure !== DAO_IMPORT_FAILURES.aiDisabled && (
                <div>
                  <Button variant="primary" loading={again.isPending} onClick={() => again.mutate(data.id)}>
                    {t('readAgain')}
                  </Button>
                </div>
              )}
              {again.isError && <Alert tone="danger">{t(readAgainRefusal(again.error), { max: DAO_IMPORT_LIMITS.readAgains })}</Alert>}
            </>
          )}
          <div>
            <h2 className="text-sm font-medium">{t('list.files')}</h2>
            <FileNames files={data.files} />
          </div>
        </CardBody>
      </Card>
    </section>
  );
}
