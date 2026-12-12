import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import { useEffect, type ReactNode } from 'react';
import { DeliveryQueueProvider, useDeliveryQueue } from '@/features/deliveries/offline/queue-provider';
import { ExpenseQueueProvider, useExpenseQueue } from '@/features/expenses/offline/queue-provider';
import { JournalQueueProvider, useJournalQueue } from '@/features/journal/offline/queue-provider';
import { SessionProvider } from '@/features/session/session-provider';
import { ControlQueueProvider, useControlQueue } from '@/features/worksites/offline/control-queue-provider';
import { files } from '@/test/file-system';
import { resetMocks } from '@/test/mocks';

// No session kept on this phone: nobody is signed in.
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async () => undefined),
  getItemAsync: jest.fn(async () => null),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const PHOTO = 'file:///caches/ImageManipulator/a.jpg';
type Queues = { deliveries: ReturnType<typeof useDeliveryQueue>; expenses: ReturnType<typeof useExpenseQueue>; journal: ReturnType<typeof useJournalQueue>; controls: ReturnType<typeof useControlQueue> };
let queues: Queues;
function Probe() {
  const held = { deliveries: useDeliveryQueue(), expenses: useExpenseQueue(), journal: useJournalQueue(), controls: useControlQueue() };
  useEffect(() => {
    queues = held;
  });
  return null;
}
const providers = (children: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>
    <SessionProvider>
      <DeliveryQueueProvider>
        <ExpenseQueueProvider>
          <JournalQueueProvider>
            <ControlQueueProvider>{children}</ControlQueueProvider>
          </JournalQueueProvider>
        </ExpenseQueueProvider>
      </DeliveryQueueProvider>
    </SessionProvider>
  </QueryClientProvider>
);

// What is being kept is never looked at: there is no one to keep it for.
const entry = {} as never;

describe('a photo given to a queue when the session has just ended', () => {
  beforeEach(resetMocks);

  it.each<[string, (held: Queues) => Promise<void>]>([
    ['a delivery note', (held) => held.deliveries.receive(entry, PHOTO)],
    ['a delivery note retaken', (held) => held.deliveries.retakePhoto('k', PHOTO)],
    ['a receipt', (held) => held.expenses.record(entry, PHOTO)],
    ['a receipt retaken', (held) => held.expenses.retakePhoto('k', PHOTO)],
    ['a note’s', (held) => held.journal.record(entry, [PHOTO])],
    ['a control’s', (held) => held.controls.record(entry, [PHOTO])],
  ])('%s: no one’s, its copy goes', async (_name, give) => {
    const view = await render(providers(<Probe />));
    files.set(PHOTO, { modificationTime: 0 });
    await give(queues);
    expect([...files.keys()]).toEqual([]);
    await view.unmount();
  });
});
