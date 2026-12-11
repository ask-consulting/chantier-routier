import { ApiError, cleanImportedText, DAO_IMPORT_ERRORS, fitPlainText, type IDaoProposal, type IValidateDaoImport } from '@chantia/shared';

/** As `ICreateWorksite`: the API's bounds on a worksite's name and code. */
export const WORKSITE_NAME_MAX = 200;
export const WORKSITE_CODE_MAX = 50;

/**
 * A text cut to a bound as the API counts it (`fitPlainText`, shared's one
 * unit: a surrogate pair or a character with its selector is one), never
 * inside a character, without the spaces at its ends. The API cuts nothing:
 * past its bound, a 400. Read from the tender, it is made one line first
 * (`cleanImportedText`, the rule `PlainText` follows): a title over two lines,
 * its tabs or its marks would be a 400 too.
 */
export const cutTo = (text: string, max: number): string => fitPlainText(cleanImportedText(text).text, max);

/** What the form proposes: the market's title (up to 500) as the worksite's name, its tender number as its code, each cut to its bound. */
export function validationDefaults(proposal: IDaoProposal): { worksiteName: string; worksiteCode: string } {
  return {
    worksiteName: cutTo(proposal.facts.label?.value ?? '', WORKSITE_NAME_MAX),
    worksiteCode: cutTo(proposal.facts.tenderNumber?.value ?? '', WORKSITE_CODE_MAX),
  };
}

export type ValidationBody = Omit<IValidateDaoImport, 'requestId'>;

/** One attempt, its key and what it sent: sent again unchanged — after a cut — it keeps its key, so the API answers the same worksite. */
export interface Attempt {
  requestId: string;
  body: ValidationBody;
}

const same = (a: ValidationBody, b: ValidationBody) =>
  a.version === b.version && a.worksiteName === b.worksiteName && a.worksiteCode === b.worksiteCode && (a.clientId ?? null) === (b.clientId ?? null);

/** The attempt to send: the last one when nothing changed, else a new key. */
export function attemptFor(last: Attempt | null, body: ValidationBody, draw: () => string = () => crypto.randomUUID()): Attempt {
  return last && same(last.body, body) ? last : { requestId: draw(), body };
}

export type ValidationFailure =
  | 'codeTaken'
  | 'stale'
  | 'duplicateNumber'
  | 'pricesNeedBudget'
  | 'requestIdTaken'
  | 'notReady'
  | 'alreadyValidated'
  | 'invalidName'
  | 'invalidCode'
  | 'unknownClient'
  | 'failed';

/** Why the worksite was not made, in the screen's words: by code first, then by field. */
export function validationFailure(error: unknown): ValidationFailure {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const fields = error.fields ?? [];
  const has = (code: string) => fields.some((field) => field.code === code);
  if (has(DAO_IMPORT_ERRORS.alreadyValidated)) return 'alreadyValidated';
  if (has(DAO_IMPORT_ERRORS.notReady)) return 'notReady';
  if (has('form.errors.worksiteCodeTaken')) return 'codeTaken';
  if (has('form.errors.stale')) return 'stale';
  if (has(DAO_IMPORT_ERRORS.duplicateNumber)) return 'duplicateNumber';
  if (has(DAO_IMPORT_ERRORS.pricesNeedBudget)) return 'pricesNeedBudget';
  if (has(DAO_IMPORT_ERRORS.requestIdTaken)) return 'requestIdTaken';
  if (has('form.errors.unknownClient')) return 'unknownClient';
  if (error.status === 400 && fields.some((field) => field.field === 'worksiteCode')) return 'invalidCode';
  if (error.status === 400 && fields.some((field) => field.field === 'worksiteName')) return 'invalidName';
  return 'failed';
}
