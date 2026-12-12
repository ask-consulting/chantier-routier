import { HSE_LIMITS } from '@chantia/shared';

/** The limit a report's problem says, from shared (the web's `problemLimit`): the photos', or the victims' for the rest. */
export const problemLimit = (key: string): number => (key.endsWith('.tooManyPhotos') ? HSE_LIMITS.photosMax : HSE_LIMITS.victimsMax);
