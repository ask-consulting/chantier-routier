'use client';

import { useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { DAO_IMPORT_ERRORS, DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS, Permission, type DaoImportStatus, type IDaoImport, type IDaoImportFile, type IDaoImportSummary } from '@chantia/shared';
import { usePermissionEverywhere } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { formatDate } from '@/shared/lib/format';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { DocumentPdfIcon, DocumentSheetIcon, DocumentWordIcon } from '@/shared/lib/icons';
import { Alert, Badge, Button, Card, CardBody, CardHeader, CardTitle, EmptyState, Skeleton, Table, TD, TH, THead, TRow, type Tone } from '@/shared/ui';
import { useDaoImport, useDaoImports, useReadDaoImportAgain, useUploadDaoImport } from '../api/dao-imports.queries';
import { DAO_EXPORTS_READY } from '../model/ready';
import { DaoExports } from './dao-exports';
import { DaoProposalReview } from './dao-proposal';
import type { ClientPicker } from './dao-validate';
import { checkDaoFiles, DOCUMENT_LIMITS, kindOf, megabytes, SHEET_LIMITS, sortChosen, type DaoFileKind, type DaoFilesSorted, type DaoZone } from '../model/dao-files';

/** A draft's id, as the API writes it: anything else in the address opens the list. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The company's space full: the files' own refusal, a 409 on `file` (as for any file sent). */
const STORAGE_FULL = 'form.errors.storageQuotaExceeded';

/** Another upload of the company under way: 429, whatever its code (docs/29). Said as a key of its own. */
const BUSY = 'busy';

/**
 * The upload's own refusals, each with its words: listed, not every
 * `DAO_IMPORT_ERRORS` — a code of another route (validation, « Relire ») is
 * never the upload's, and would have no words here. Any other said generically.
 */
const REFUSALS = new Set<string>([DAO_IMPORT_ERRORS.fileType, DAO_IMPORT_ERRORS.tooManyFiles, DAO_IMPORT_ERRORS.tooLarge, DAO_IMPORT_ERRORS.noFile]);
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
export function DaoImportsScreen({ ClientPicker }: { ClientPicker: ClientPicker }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const asked = params.get('draft');
  const draft = asked && ID.test(asked) ? asked : null;
  const open = (id: string) => router.push(`${pathname}?${new URLSearchParams({ draft: id }).toString()}`);
  return draft ? <Draft id={draft} onBack={() => router.push(pathname)} ClientPicker={ClientPicker} /> : <Drafts onOpen={open} />;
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

/**
 * Names from the files sent: text only, each isolated — an Arabic one never turns the list round. A file whose text was cut says so.
 * A name, never a link: a DAO's original files are not offered for download — its sheet, text and exports are.
 */
function FileNames({ files }: { files: readonly IDaoImportFile[] }) {
  const t = useTranslations('daoImports');
  return (
    <ul className="flex flex-col">
      {files.map((file) => (
        <li key={file.id} className="break-all">
          <bdi>{file.originalName}</bdi>
          {file.truncated && <span className="ms-2 text-xs text-fg-muted">{t('list.readInPart')}</span>}
        </li>
      ))}
    </ul>
  );
}

function Upload({ onSent }: { onSent: (id: string) => void }) {
  const t = useTranslations('daoImports');
  const [documents, setDocuments] = useState<File[]>([]);
  const [sheets, setSheets] = useState<File[]>([]);
  const [notes, setNotes] = useState<Pick<DaoFilesSorted, 'moved' | 'rejected'>>({ moved: [], rejected: [] });
  const [progress, setProgress] = useState(0);
  const upload = useUploadDaoImport(setProgress);
  const codes = upload.error instanceof ApiError ? (upload.error.fields ?? []).map((field) => field.code) : [];
  const busy = upload.error instanceof ApiError && upload.error.status === 429;
  const apiRefusal = busy ? BUSY : codes.includes(STORAGE_FULL) ? STORAGE_FULL : codes.find((code) => REFUSALS.has(code));
  const check = checkDaoFiles(documents, sheets);
  const chosenAny = documents.length + sheets.length > 0;
  // Nothing chosen yet is not a refusal: said once a file is there.
  const refused = chosenAny && 'refused' in check ? check.refused : null;
  const limits = {
    max: DOCUMENT_LIMITS.files,
    documentMb: megabytes(DOCUMENT_LIMITS.bytes),
    sheetMb: megabytes(SHEET_LIMITS.bytes),
    totalMb: megabytes(DAO_IMPORT_LIMITS.draftBytes),
  };

  const add = (chosen: File[], zone: DaoZone) => {
    upload.reset();
    const sorted = sortChosen(chosen, zone);
    setDocuments((current) => [...current, ...sorted.documents]);
    setSheets((current) => [...current, ...sorted.sheets]);
    setNotes({ moved: sorted.moved, rejected: sorted.rejected });
  };
  const remove = (zone: DaoZone, index: number) => {
    upload.reset();
    setNotes({ moved: [], rejected: [] });
    (zone === 'documents' ? setDocuments : setSheets)((current) => current.filter((_, at) => at !== index));
  };
  const send = () => {
    if ('files' in check) {
      setProgress(0);
      upload.mutate(check.files, { onSuccess: (draft) => onSent(draft.id) });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('upload.title')}</CardTitle>
      </CardHeader>
      <CardBody className="flex flex-col gap-stack">
        <div className="grid gap-stack md:grid-cols-2">
          <DropZone zone="documents" files={documents} disabled={upload.isPending} onAdd={add} onRemove={remove} hint={t('upload.documents.hint', { max: DOCUMENT_LIMITS.files })} />
          <DropZone zone="sheet" files={sheets} disabled={upload.isPending} onAdd={add} onRemove={remove} hint={t('upload.sheet.hint')} />
        </div>
        {(notes.moved.length > 0 || notes.rejected.length > 0) && (
          <ul className="flex flex-col gap-1 text-sm">
            {notes.moved.map(({ name, to }, index) => (
              <li key={`moved-${index}`} className="text-fg-muted">
                {t(to === 'sheet' ? 'upload.movedToSheet' : 'upload.movedToDocuments', { name })}
              </li>
            ))}
            {notes.rejected.map(({ name }, index) => (
              <li key={`rejected-${index}`} className="text-danger">
                {t('upload.rejectedType', { name })}
              </li>
            ))}
          </ul>
        )}
        {refused ? (
          <Alert tone="danger">{t(`errors.${refused}`, limits)}</Alert>
        ) : (
          upload.isError && (
            <Alert tone="danger">
              {apiRefusal === BUSY
                ? t('errors.busy')
                : apiRefusal === STORAGE_FULL
                  ? t('errors.storageFull')
                  : apiRefusal
                    ? t(`errors.${apiRefusal.split('.').pop()}`, limits)
                    : t('errors.other')}
            </Alert>
          )
        )}
        {upload.isPending && (
          <p role="status" className="text-sm text-fg-muted">
            {t('upload.sending', { percent: Math.round(progress * 100) })}
          </p>
        )}
        <div>
          <Button variant="primary" loading={upload.isPending} disabled={!('files' in check)} onClick={send}>
            {t('upload.send')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

const ACCEPT: Record<DaoZone, string> = {
  documents: '.pdf,application/pdf,.doc,application/msword,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  sheet: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const KIND_ICON: Record<DaoFileKind, typeof DocumentPdfIcon> = { pdf: DocumentPdfIcon, doc: DocumentWordIcon, docx: DocumentWordIcon, xlsx: DocumentSheetIcon };

/** One place to put files: its own kinds, each file with its kind, its name as text only, its size — and « Retirer » before it is sent. */
function DropZone({
  zone,
  files,
  hint,
  disabled,
  onAdd,
  onRemove,
}: {
  zone: DaoZone;
  files: readonly File[];
  hint: string;
  disabled: boolean;
  onAdd: (chosen: File[], zone: DaoZone) => void;
  onRemove: (zone: DaoZone, index: number) => void;
}) {
  const t = useTranslations('daoImports.upload');
  const locale = useLocale() as Locale;
  const input = useRef<HTMLInputElement>(null);
  const title = t(`${zone}.title`);
  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-surface border border-dashed border-border p-3">
      <h3 className="font-medium">{title}</h3>
      <p className="text-sm text-fg-muted">{hint}</p>
      {files.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {files.map((file, index) => {
            const kind = kindOf(file.name) as DaoFileKind;
            const Icon = KIND_ICON[kind];
            return (
              <li key={`${file.name}-${index}`} className="flex items-center gap-2">
                <Icon className="size-4 shrink-0 text-fg-muted" aria-hidden />
                <span className="shrink-0 text-xs font-medium text-fg-muted">{t(`kind.${kind}`)}</span>
                <bdi className="min-w-0 flex-1 break-all">{file.name}</bdi>
                <span className="shrink-0 text-xs text-fg-muted">{fileSize(file.size, locale)}</span>
                <Button size="sm" variant="ghost" disabled={disabled} aria-label={t('removeNamed', { name: file.name })} onClick={() => onRemove(zone, index)}>
                  {t('remove')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => input.current?.click()}>
          {t(`${zone}.choose`)}
        </Button>
        <input
          ref={input}
          type="file"
          multiple={zone === 'documents'}
          className="sr-only"
          aria-label={t(`${zone}.choose`)}
          accept={ACCEPT[zone]}
          onChange={(event) => {
            onAdd([...(event.target.files ?? [])], zone);
            event.target.value = '';
          }}
        />
      </div>
    </section>
  );
}

/** A file's size as a person reads it: kilobytes under a megabyte, then megabytes. */
function fileSize(bytes: number, locale: Locale): string {
  const mega = bytes >= 1024 * 1024;
  return new Intl.NumberFormat(intlLocale(locale), { style: 'unit', unit: mega ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1 }).format(bytes / (mega ? 1024 * 1024 : 1024));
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

function Draft({ id, onBack, ClientPicker }: { id: string; onBack: () => void; ClientPicker: ClientPicker }) {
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
          {/* A document cut at a bound when it was read: lines of the schedule may be missing — said per file, its name as text only. */}
          {data.status === 'ready' &&
            data.files
              .filter((file) => file.truncated)
              .map((file) => (
                <Alert key={file.id} tone="signal">
                  <bdi>{file.originalName}</bdi> {t('readInPart')}
                </Alert>
              ))}
          {data.status === 'failed' && (
            <>
              {/* A key the screen knows, never a word from the provider. */}
              <Alert tone="danger">{data.failure && FAILURES.has(data.failure) ? t(`failures.${data.failure.split('.').pop()}`, { max: DAO_IMPORT_LIMITS.pdfPages }) : t('failures.other')}</Alert>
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
      {data.status === 'ready' && data.proposal && <DaoProposalReview draft={data} proposal={data.proposal} ClientPicker={ClientPicker} />}
      {/* What was read, exported — for whoever reads the draft; validated or not, the API answers the same. */}
      {DAO_EXPORTS_READY && data.status === 'ready' && (
        <Card>
          <CardBody>
            <DaoExports draftId={data.id} />
          </CardBody>
        </Card>
      )}
    </section>
  );
}
