import type { ICreateHseAction, IHseEvent } from '@chantia/shared';

type Content = Omit<ICreateHseAction, 'requestId'>;

/** One sending of an action: its key, what it said, and the actions read before it left. */
export interface ActionTry {
  requestId: string;
  content: Content;
  known: readonly string[];
}

export const sameAction = (a: Content, b: Content): boolean => a.text === b.text && a.ownerId === b.ownerId && a.dueOn === b.dueOn;

/** Whether a try with no answer was recorded after all: an action not there before, saying the same for the same day. */
export const alreadyThere = (sent: ActionTry, event: IHseEvent | undefined): boolean =>
  (event?.actions ?? []).some((action) => !sent.known.includes(action.id) && action.text === sent.content.text && action.dueOn === (sent.content.dueOn ?? null));
