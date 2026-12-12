'use client';

import { useEffect, useRef, type HTMLAttributes } from 'react';
import { cn } from '@/shared/lib/cn';
import { Alert } from './alert';
import type { Tone } from './badge';

interface AnswerAlertProps extends HTMLAttributes<HTMLDivElement> {
  tone?: Tone;
  /** What is being answered: another one — a press again, another refusal — brings the message back. */
  answer: unknown;
}

/**
 * What became of a press, in a form longer than a phone: brought on screen and
 * given the focus, since the button pressed may be far below it.
 */
export function AnswerAlert({ tone, answer, className, ...props }: AnswerAlertProps) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: 'center' });
  }, [answer]);
  return (
    <div ref={box} tabIndex={-1} className={cn('rounded-surface', className)}>
      <Alert tone={tone} {...props} />
    </div>
  );
}
