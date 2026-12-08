import { Suspense } from 'react';
import { LoginForm } from '@/features/auth';

export default function Page() {
  return (
    // The form reads a notice from the address, on the client.
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
