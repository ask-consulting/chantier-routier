import { cn } from '@/shared/lib/cn';
import type { Tone } from './badge';

/**
 * A person or a worksite, drawn as their initials in a coloured disc.
 *
 * The interface is built around faces — who posted, who is on site, which
 * worksite moved — and until the API stores photos, initials are the face. The
 * disc takes a *tone*, like `Badge`, never a colour: the tone carries no meaning
 * here, it only tells two neighbours apart, so it is handed in by the caller.
 */
export type AvatarSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZES: Record<AvatarSize, string> = {
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-12 text-base',
  xl: 'size-20 text-2xl',
};

const TONES: Record<Tone, string> = {
  neutral: 'bg-neutral-subtle text-neutral-on-subtle',
  info: 'bg-primary-subtle text-primary-on-subtle',
  signal: 'bg-signal-subtle text-signal-on-subtle',
  success: 'bg-success-subtle text-success-on-subtle',
  danger: 'bg-danger-subtle text-danger-on-subtle',
};

/**
 * The first letter of the first two words: « Karim Ben Salah » → « KB ».
 *
 * Two, not three: a third letter no longer fits a 32px disc. A single word gives
 * a single letter, and an empty name gives an empty string rather than a crash.
 */
export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toLocaleUpperCase())
    .join('');
}

/**
 * A tone picked from a name, always the same for the same name.
 *
 * For a worksite or a person with no colour of their own: neighbours in a list
 * should not all be blue, and a worksite should keep its colour from one visit
 * to the next. `danger` is left out on purpose — red means something here.
 */
const SEEDED: readonly Tone[] = ['info', 'success', 'signal', 'neutral'];

export function toneFor(seed: string): Tone {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  }
  return SEEDED[hash % SEEDED.length]!;
}

export interface AvatarProps {
  /** Full name. Read aloud by a screen reader unless `decorative`. */
  name: string;
  /** Overrides the computed initials — a worksite code reads better than its initials. */
  label?: string;
  tone?: Tone;
  size?: AvatarSize;
  /** Set when the name is already written next to the disc: it would be read twice. */
  decorative?: boolean;
  className?: string;
}

export function Avatar({
  name,
  label,
  tone = 'info',
  size = 'md',
  decorative = false,
  className,
}: AvatarProps) {
  return (
    <span
      className={cn(
        'inline-grid shrink-0 place-items-center rounded-full font-semibold',
        SIZES[size],
        TONES[tone],
        className,
      )}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}
    >
      {label ?? initialsOf(name)}
    </span>
  );
}
