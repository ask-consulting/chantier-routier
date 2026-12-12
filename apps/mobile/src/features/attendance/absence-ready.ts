/**
 * Why a worker is absent, under « Absent » (docs/21): open, the API takes
 * `absence` on the roll call's PUT and protects a leave by the day's version.
 * Kept as a switch for one version, as on the web, then it goes. Closed, a
 * tap is sent as before — no `absence`, no reason shown.
 */
export const ABSENCE_KIND_READY: boolean = true;
