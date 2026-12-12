'use client';

import { UserKind } from '@chantia/shared';
import { useSession } from './session-provider';

/**
 * An account of another company — an engineer, a client. Some readings are the
 * company's own whatever the profile grants: the API refuses them to it, and
 * the screen does not offer them.
 */
export const useOutsideParty = (): boolean => useSession().user?.kind === UserKind.EXTERNAL;
