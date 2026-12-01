'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, Avatar, Button, Card } from '@/shared/ui';
import { ChevronRightIcon, SuccessIcon } from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { DEMO_PRESENT, DEMO_TEAM, DEMO_WORKSITE, markAll, togglePresence } from '../model/team';

/**
 * The roll call, one tap per person.
 *
 * Each row is a single big button: the whole width is the target, which is what
 * a thumb in a work glove can hit. Present rows turn green *and* say
 * « Présent » — the colour is never the only channel. The count at the top
 * moves as people are tapped, so the foreman sees « 14 / 16 » without counting.
 */
export function TeamPage() {
  const t = useTranslations('team');
  const [present, setPresent] = useState<ReadonlySet<string>>(() => new Set(DEMO_PRESENT));
  const [validated, setValidated] = useState(false);

  const change = (next: Set<string>) => {
    setPresent(next);
    setValidated(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <p className="text-xs text-fg-muted">{t('demoNotice')}</p>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{t('title')}</h1>
            <p className="text-sm text-fg-muted">{DEMO_WORKSITE}</p>
          </div>
          <p className="text-end" aria-live="polite">
            <span className="block text-2xl font-semibold text-success tabular-nums">
              {present.size} / {DEMO_TEAM.length}
            </span>
            <span className="text-xs text-fg-muted">{t('present')}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-fg-muted">{t('hint')}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => change(markAll(DEMO_TEAM, true))}>
              {t('allPresent')}
            </Button>
            <Button size="sm" onClick={() => change(markAll(DEMO_TEAM, false))}>
              {t('nobody')}
            </Button>
          </div>
        </div>

        <ul className="flex flex-col gap-2">
          {DEMO_TEAM.map((member) => {
            const here = present.has(member.id);
            return (
              <li key={member.id} className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  aria-pressed={here}
                  onClick={() => change(togglePresence(present, member.id))}
                  className={cn(
                    'flex min-w-0 flex-1 items-center gap-3 rounded-xl border-2 p-2.5 text-start transition-colors',
                    here ? 'border-success bg-success-subtle' : 'border-border bg-surface-raised hover:bg-surface-muted',
                  )}
                >
                  <Avatar name={member.name} tone={member.tone} size="lg" decorative />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold">{member.name}</span>
                    <span className="text-sm text-fg-muted">{member.role}</span>
                  </span>
                  <span
                    className={cn(
                      'inline-flex h-8 shrink-0 items-center rounded-full px-3 text-sm font-semibold',
                      here ? 'bg-success text-fg-on-accent' : 'bg-surface-muted text-fg-muted',
                    )}
                  >
                    {here ? t('here') : t('absent')}
                  </span>
                </button>
                {/* Beside the row, not inside it: a link in a button is two
                  * targets in one, and the tap would go to whichever won. */}
                <Link
                  href={`/team/${member.id}`}
                  aria-label={t('profile', { name: member.name })}
                  className="grid w-10 shrink-0 place-items-center rounded-xl text-fg-muted hover:bg-surface-muted hover:text-fg"
                >
                  <ChevronRightIcon className="size-5 rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>

        {validated ? (
          <Alert tone="success">
            <span className="flex items-center gap-2">
              <SuccessIcon className="size-4 shrink-0" aria-hidden />
              {t('validated', { count: present.size })}
            </span>
          </Alert>
        ) : (
          <Button variant="primary" className="h-12 text-base" onClick={() => setValidated(true)}>
            {t('validate')}
          </Button>
        )}
      </Card>
    </div>
  );
}
