/**
 * The position at roll call (docs/31): the site manager's phone, once, when
 * the day's roll call is validated. Declared by the phone, indicative, never
 * proof, never used for a sanction nor for pay. Only the verdict is kept,
 * never the latitude nor the longitude.
 */

/** What the phone sends with the validation, in `position`; `null` without one. */
export interface IAttendancePosition {
  /** Decimal degrees, −90 to 90. */
  lat: number;
  /** Decimal degrees, −180 to 180. */
  lng: number;
  /** The accuracy the phone declares, in metres: positive. */
  accuracyM: number;
  /** When the phone read it: `location.timestamp`, in ISO. */
  at: string;
  /** Android only: the system says the position is simulated. Absent on iOS, where nothing tells. */
  mocked?: boolean;
}

/** The worksite's point, from its sheet. */
export interface ISitePoint {
  latitude: number;
  longitude: number;
}

export const POSITION_VERDICTS = ['inside', 'outside', 'unknown'] as const;
export type PositionVerdict = (typeof POSITION_VERDICTS)[number];

/** Why a verdict is `unknown`: said apart, « sans position » is not « position imprécise ». */
export const POSITION_REASONS = ['noPosition', 'notToday', 'noSitePoint', 'mocked', 'stale', 'imprecise'] as const;
export type PositionReason = (typeof POSITION_REASONS)[number];

/** What the server keeps of a validation's position: the verdict and its terms, never a coordinate. */
export interface IPositionVerdict {
  verdict: PositionVerdict;
  /** Set exactly when the verdict is `unknown`. */
  reason: PositionReason | null;
  /** To the nearest `distanceStepM`; `null` without a position or without a site point. */
  distanceM: number | null;
  /** Beyond `distanceCapFactor` × the radius: `distanceM` is that bound, « au-delà de N m », never the exact value. */
  distanceCapped: boolean;
  /** The declared accuracy, to the metre; `null` without a position. */
  accuracyM: number | null;
  /** The radius the verdict was made with: a radius changed later does not change it. */
  radiusM: number;
}
