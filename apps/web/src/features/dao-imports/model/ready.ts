import { ALL_READY } from '@/shared/config/readiness';

/**
 * Whether « Lire un DAO » is offered (docs/29): open since the reading itself
 * is served (#510) — a draft with its Excel is read without AI; PDFs alone,
 * until there is a key, fail as `aiDisabled`, said so.
 */
export const DAO_IMPORTS_READY = true as boolean;

/**
 * Whether screen 2 takes corrections (docs/29): its route, `PUT …/proposal`,
 * comes with the back's PR 6a (#550). Off until it is on develop.
 */
export const DAO_PROPOSAL_EDIT_READY: boolean = ALL_READY || false;

/**
 * Whether a read draft offers its exports — the schedule as CSV, the sheet
 * as `resume.json` (docs/29): off until the back serves
 * `GET /dao-imports/:id/exports/*`. Never an original file, open or not.
 */
export const DAO_EXPORTS_READY: boolean = ALL_READY || false;
