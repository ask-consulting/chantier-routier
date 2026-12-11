'use client';

import { useRef, useState, type ComponentType } from 'react';
import { useTranslations } from 'next-intl';
import { plainTextLength, type IDaoImport, type IDaoProposal } from '@chantia/shared';
import { Alert, Button, ButtonLink, Card, CardBody, CardHeader, CardTitle, Field } from '@/shared/ui';
import { useValidateDaoImport } from '../api/dao-imports.queries';
import { attemptFor, validationDefaults, validationFailure, WORKSITE_CODE_MAX, WORKSITE_NAME_MAX, type Attempt } from '../model/validate';

/**
 * The client picker belongs to the clients feature, and features do not
 * import each other: the `/dao-imports` route hands it in, as `/worksites`
 * does. Declared here, by the consumer.
 */
export interface ClientPickerProps {
  label: string;
  /** A client id, or `''` for none. */
  value: string;
  onChange: (clientId: string) => void;
  error?: string;
}
export type ClientPicker = ComponentType<ClientPickerProps>;

/** A worksite made by this draft: said, with the way to it — never a second one. */
export function DaoWorksiteMade({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('daoImports.review.validate');
  return (
    <Alert tone="success">
      <div className="flex flex-wrap items-center gap-2">
        <span>{t('made')}</span>
        <ButtonLink href={`/worksites/${encodeURIComponent(worksiteId)}`} size="sm" variant="secondary">
          {t('open')}
        </ButtonLink>
      </div>
    </Alert>
  );
}

/** A name or a code as the API takes it: not empty once trimmed, within its bound as shared counts it. */
const fits = (text: string, max: number): boolean => {
  const length = plainTextLength(text.trim());
  return length > 0 && length <= max;
};

/**
 * « Créer le chantier » (docs/29, #568): the worksite and its contract from
 * the proposal **as kept** — the corrections not saved yet are not in it, so
 * it waits for them. The name and the code are proposed from the tender,
 * cut to their bounds (`fitPlainText`); the project owner is optional.
 *
 * One key per body (`attemptFor`): sent again unchanged after a cut, the API
 * answers the same worksite rather than making a second one.
 */
export function DaoValidate({
  draft,
  version,
  proposal,
  unsaved,
  ClientPicker,
}: {
  draft: IDaoImport;
  /** The draft's version read, 1 at least: the API refuses any other. */
  version: number;
  proposal: IDaoProposal;
  unsaved: boolean;
  ClientPicker: ClientPicker;
}) {
  const t = useTranslations('daoImports.review.validate');
  const [values, setValues] = useState(() => ({ ...validationDefaults(proposal), clientId: '' }));
  const last = useRef<Attempt | null>(null);
  const validate = useValidateDaoImport(draft.id);
  const nameOk = fits(values.worksiteName, WORKSITE_NAME_MAX);
  const codeOk = fits(values.worksiteCode, WORKSITE_CODE_MAX);
  const failure = validate.isError ? validationFailure(validate.error) : null;

  const send = () => {
    // A key the API holds for another body: the next try draws a new one.
    if (failure === 'requestIdTaken') {
      last.current = null;
    }
    const attempt = attemptFor(last.current, {
      version,
      worksiteName: values.worksiteName.trim(),
      worksiteCode: values.worksiteCode.trim(),
      clientId: values.clientId || null,
    });
    last.current = attempt;
    validate.mutate({ requestId: attempt.requestId, ...attempt.body });
  };
  const set = (field: keyof typeof values) => (value: string) => {
    validate.reset();
    setValues((before) => ({ ...before, [field]: value }));
  };

  if (validate.data) {
    return <DaoWorksiteMade worksiteId={validate.data.worksiteId} />;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardBody className="flex flex-col gap-stack">
        <p className="text-sm text-fg-muted">{t('intro')}</p>
        {unsaved && <Alert tone="info">{t('saveFirst')}</Alert>}
        <Field
          label={t('name')}
          required
          hint={t('nameHint', { max: WORKSITE_NAME_MAX })}
          error={values.worksiteName.trim() !== '' && !nameOk ? t('tooLong', { max: WORKSITE_NAME_MAX }) : failure === 'invalidName' ? t('errors.invalidName') : undefined}
          value={values.worksiteName}
          onChange={(event) => set('worksiteName')(event.target.value)}
        />
        <Field
          label={t('code')}
          required
          hint={t('codeHint', { max: WORKSITE_CODE_MAX })}
          error={
            values.worksiteCode.trim() !== '' && !codeOk
              ? t('tooLong', { max: WORKSITE_CODE_MAX })
              : failure === 'codeTaken' || failure === 'invalidCode'
                ? t(`errors.${failure}`)
                : undefined
          }
          value={values.worksiteCode}
          onChange={(event) => set('worksiteCode')(event.target.value)}
        />
        <ClientPicker
          label={t('client')}
          value={values.clientId}
          error={failure === 'unknownClient' ? t('errors.unknownClient') : undefined}
          onChange={set('clientId')}
        />
        {failure !== null && !['invalidName', 'invalidCode', 'codeTaken', 'unknownClient'].includes(failure) && (
          <Alert tone="danger">{t(`errors.${failure}`)}</Alert>
        )}
        <div>
          <Button variant="primary" loading={validate.isPending} disabled={unsaved || !nameOk || !codeOk} onClick={send}>
            {t('create')}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}
