'use client';

import { useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';

export interface SelectOption {
  value: string;
  label: string;
  /**
   * The heading it is listed under — a phase, a family. Options following each
   * other under the same one share an `<optgroup>`: a long list read by its
   * headings, the browser's own way, on a phone too.
   */
  group?: string;
  /**
   * What tells one group from the next when two headings read the same — two
   * phases both named « Terrassement ». Defaults to the heading.
   */
  groupId?: string;
}

/** Runs of options under the same heading, in order; options with none stand alone. */
function grouped(options: readonly SelectOption[]): { group: string | undefined; id: string | undefined; options: SelectOption[] }[] {
  const runs: { group: string | undefined; id: string | undefined; options: SelectOption[] }[] = [];
  for (const option of options) {
    const last = runs[runs.length - 1];
    const id = option.group === undefined ? undefined : (option.groupId ?? option.group);
    if (last && last.id !== undefined && last.id === id) {
      last.options.push(option);
    } else {
      runs.push({ group: option.group, id, options: [option] });
    }
  }
  return runs;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id'> {
  label: string;
  options: readonly SelectOption[];
  /** Shown under the field until an error replaces it. */
  hint?: ReactNode;
  /** The API's message. Its presence is what puts the field in the error state. */
  error?: ReactNode;
  /**
   * Hides the label visually and keeps it for screen readers. For a filter bar,
   * where a row of labelled boxes costs more room than it explains — the label
   * still exists, it is simply not drawn.
   */
  labelHidden?: boolean;
}

/**
 * A labelled `<select>`, wired the same way `Field` wires an input.
 *
 * **A native select, on purpose.** A custom listbox would need the roving focus,
 * the type-ahead, the touch behaviour and the screen-reader semantics that this
 * element already has — and on a phone, the browser's own wheel is better than
 * anything we would draw. The day a filter needs multi-select or search, that is
 * a different component with a different name, not a rewrite of this one.
 */
export function Select({
  label,
  options,
  hint,
  error,
  labelHidden = false,
  className,
  ...props
}: SelectProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ');

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={cn('text-sm font-medium text-fg', labelHidden && 'sr-only')}>
        {label}
      </label>

      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cn(
          'h-10 rounded-control border bg-surface-raised px-3 text-sm text-fg',
          'transition-colors disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-fg-muted',
          error ? 'border-danger' : 'border-border-strong',
          className,
        )}
        {...props}
      >
        {grouped(options).map((run, index) => {
          const items = run.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ));
          return run.group === undefined ? (
            items
          ) : (
            <optgroup key={`${index}-${run.id}`} label={run.group}>
              {items}
            </optgroup>
          );
        })}
      </select>

      {error ? (
        <p id={errorId} className="text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="text-xs text-fg-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
