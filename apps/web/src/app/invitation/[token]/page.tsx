import { InvitationFromLink } from '@/features/auth';

/**
 * A link sent before #166 (`/invitation/<token>`): taken over on the client —
 * the token kept in memory, the address wiped to `/invitation` — and handled
 * as the new form is. Such links pass through the host's logs this once, until
 * they expire; nothing sent from now on does.
 */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InvitationFromLink fromPath={token} />;
}
