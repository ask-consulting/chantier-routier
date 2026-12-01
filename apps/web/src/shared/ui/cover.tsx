import type { HTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';
import type { Tone } from './badge';

/**
 * The band across the top of a card or a profile — where a photo will go.
 *
 * Until the API stores photos, it is the tone's pale fill: enough to tell two
 * worksites apart at a glance, and honest, where a stock picture of a road
 * would be a lie about this one. Content laid on it (a badge, a back link) is
 * passed as children and positioned by the caller.
 */
const COVERS: Record<Tone, string> = {
  neutral: 'bg-neutral-subtle text-neutral-on-subtle',
  info: 'bg-primary-subtle text-primary-on-subtle',
  signal: 'bg-signal-subtle text-signal-on-subtle',
  success: 'bg-success-subtle text-success-on-subtle',
  danger: 'bg-danger-subtle text-danger-on-subtle',
};

export interface CoverProps extends HTMLAttributes<HTMLDivElement> {
  tone?: Tone;
}

export function Cover({ tone = 'info', className, ...props }: CoverProps) {
  return <div className={cn('relative overflow-hidden', COVERS[tone], className)} {...props} />;
}
