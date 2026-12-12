import { hseOccurredAt, type HseEventKind, type HseSeverity, type ICreateHseEvent, saysSomething } from '@chantia/shared';

/** What a report says, as it is kept. */
export interface HseReportContent {
  kind: HseEventKind;
  severity: HseSeverity | null;
  occurredAt: Date;
  taskId: string | null;
  place: string | null;
  description: string | null;
  immediateActions: string | null;
  victims: string[];
  photoIds: string[];
}

/** A text that says something, or none. */
export const text = (value: string | null | undefined): string | null => (value !== null && value !== undefined && saysSomething(value) ? value : null);

/**
 * What a body says once kept, taken at `now`: an empty text is none, a time
 * ahead of the clock is `now`. A near miss's victims or severity are not left
 * out: refused when it is new (`hseEventProblems`), another content when it is
 * sent again.
 */
export function contentOf(data: ICreateHseEvent, now: Date): HseReportContent {
  return {
    kind: data.kind,
    severity: data.severity ?? null,
    occurredAt: new Date(hseOccurredAt(data.occurredAt, now)),
    taskId: data.taskId ?? null,
    place: text(data.place),
    // Said something: the body's rule (`PlainText`, required).
    description: data.description,
    immediateActions: text(data.immediateActions),
    victims: data.victims ?? [],
    photoIds: data.photoIds ?? [],
  };
}

/** The same report said twice: the victims in any order, the photos in theirs. */
export function sameContent(one: HseReportContent, other: HseReportContent): boolean {
  const said = ({ kind, severity, occurredAt, taskId, place, description, immediateActions, victims, photoIds }: HseReportContent) =>
    JSON.stringify([kind, severity, occurredAt.getTime(), taskId, place, description, immediateActions, [...victims].sort(), photoIds]);
  return said(one) === said(other);
}
