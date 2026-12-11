import { Redirect, useLocalSearchParams } from 'expo-router';
import { ClientScreen } from '@/features/clients/ui/clients-screen';
import { isUuid } from '@/shared/lib/uuid';

/** One client's contacts — from a link, a client's id or home. */
export default function ClientRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return isUuid(id) ? <ClientScreen clientId={id} /> : <Redirect href="/" />;
}
