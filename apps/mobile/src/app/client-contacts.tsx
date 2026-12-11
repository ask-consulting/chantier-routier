import { Redirect, useLocalSearchParams } from 'expo-router';
import { ClientContactsScreen } from '@/features/client-contacts/ui/client-contacts-screen';
import { isUuid } from '@/shared/lib/uuid';

/** The worksite's client contacts — from its page. From a link: a worksite's id, or home, before anything is read or kept. */
export default function ClientContactsRoute() {
  const { worksite } = useLocalSearchParams<{ worksite?: string }>();
  return isUuid(worksite) ? <ClientContactsScreen worksiteId={worksite} /> : <Redirect href="/" />;
}
