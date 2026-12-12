'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { SendOnce } from '@/shared/api/send-once';
import { savedNothing } from '@/shared/lib/request-id';
import { Alert, Button, ConfirmDialog, Drawer } from '@/shared/ui';
import { useRefreshSubcontracts } from '../api/subcontract.queries';

/**
 * One send of a form that records something, held once it may be recorded.
 *
 * Left without an answer, what was sent goes again as it is — its key, the
 * version or the statement it was based on included — whatever is read since:
 * the API records it once. A refusal of that second send says nothing of the
 * first. The only other way out is to give it up, after a question.
 */
export function useHeldSend<Body>(send: SendOnce<unknown, Error, Body, unknown>, onClose: () => void) {
  const refresh = useRefreshSubcontracts();
  const [held, setHeld] = useState<{ body: Body } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const turnedDown = send.isError && savedNothing(send.error);

  return {
    held: held !== null,
    /** Closed from the press: what is shown while it goes is what went. */
    fixed: held !== null || send.isPending,
    busy: send.isPending && !send.isPaused,
    pending: send.isPending,
    leaving,
    /** Held, what the last send came to; else `null`: the form words its own refusal. */
    answer: held === null ? null : turnedDown ? ('refusedAfterSilence' as const) : ('mayBeSaved' as const),
    /** `make`: the body of a first send, `null` when the form is not ready. */
    submit: (make: () => Body | null) => {
      const body = held ? held.body : make();
      if (body === null) {
        return;
      }
      send.mutate(body, {
        onSuccess: onClose,
        onError: (error) => {
          if (!savedNothing(error)) {
            setHeld({ body });
          }
        },
      });
    },
    leave: () => {
      // Waiting for the network, nothing has left: that send is taken back. Gone meanwhile, it is waited for.
      if (send.isPaused && !send.takeBack()) {
        return;
      }
      if (held) {
        setLeaving(true);
      } else {
        onClose();
      }
    },
    stay: () => setLeaving(false),
    giveUp: () => {
      // It may be there: the list says so before anyone types it again.
      void refresh();
      onClose();
    },
  };
}

interface SendDrawerProps {
  /** The form's id, for the button outside it. */
  id: string;
  title: string;
  submitLabel: string;
  sending: Omit<ReturnType<typeof useHeldSend<unknown>>, 'submit'>;
  /** The refusals that belong to no field, worded. */
  general: readonly string[];
  onSubmit: () => void;
  children: ReactNode;
}

/** The drawer of such a form: its fields closed once sent, what became of it said by the button pressed. */
export function SendDrawer({ id, title, submitLabel, sending, general, onSubmit, children }: SendDrawerProps) {
  const t = useTranslations('subcontracts');
  const { held, answer } = sending;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <>
      <Drawer
        open
        title={title}
        closeLabel={t('close')}
        onClose={sending.leave}
        busy={sending.busy}
        notice={
          answer ? (
            <Alert tone={answer === 'mayBeSaved' ? 'signal' : 'danger'}>{t(answer)}</Alert>
          ) : (
            general.map((said) => (
              <Alert key={said} tone="danger">
                {said}
              </Alert>
            ))
          )
        }
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={sending.leave} disabled={sending.busy}>
              {t(held ? 'giveUp' : 'cancel')}
            </Button>
            <Button variant="primary" type="submit" form={id} loading={sending.pending}>
              {held ? t('sendAgain') : submitLabel}
            </Button>
          </div>
        }
      >
        <form id={id} noValidate onSubmit={submit}>
          <fieldset disabled={sending.fixed} className="flex min-w-0 flex-col gap-section">
            {children}
          </fieldset>
        </form>
      </Drawer>
      <ConfirmDialog
        open={sending.leaving}
        tone="danger"
        title={t('giveUpTitle')}
        description={t('giveUpDescription')}
        confirmLabel={t('giveUp')}
        cancelLabel={t('giveUpBack')}
        onConfirm={sending.giveUp}
        onCancel={sending.stay}
      />
    </>
  );
}
