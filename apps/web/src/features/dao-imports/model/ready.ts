/**
 * Whether « Lire un DAO » is offered (docs/29): open since the reading itself
 * is served (#510) — a draft with its Excel is read without AI; PDFs alone,
 * until there is a key, fail as `aiDisabled`, said so.
 */
export const DAO_IMPORTS_READY = true as boolean;
