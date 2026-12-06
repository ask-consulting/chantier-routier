import { InvitationFromLink } from '@/features/auth';

/** `/invitation#<token>`: the token in the fragment, read and wiped by the page itself (#166). */
export default function Page() {
  return <InvitationFromLink />;
}
