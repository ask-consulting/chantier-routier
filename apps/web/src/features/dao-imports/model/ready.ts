/**
 * Whether « Lire un DAO » is offered (docs/29): open since the reading itself
 * is served (#510) — a draft with its Excel is read without AI; PDFs alone,
 * until there is a key, fail as `aiDisabled`, said so.
 */
export const DAO_IMPORTS_READY = true as boolean;

/**
 * Whether screen 2 takes corrections and makes the worksite (docs/29): open
 * since the back serves `PUT …/proposal` (#550) and `POST …/validate` (#568).
 */
export const DAO_PROPOSAL_EDIT_READY = true as boolean;

/**
 * Whether a read draft offers its exports — the schedule as CSV, the sheet
 * as `resume.json` (docs/29): open since the back serves
 * `GET /dao-imports/:id/exports/*` (#581). Never an original file.
 */
export const DAO_EXPORTS_READY = true as boolean;
