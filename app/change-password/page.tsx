import type { Metadata } from 'next';
import { requireSession } from '@/src/lib/auth-guards';
import { ChangePasswordForm } from './change-password-form';

export const metadata: Metadata = { title: 'Change Password' };

// Outside the app layout on purpose: that layout sends people with a forced change here
export default async function ChangePasswordPage() {
  const { user } = await requireSession();

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-md space-y-6 rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold tracking-tight">
            {user.mustChangePassword ? 'Choose your own password' : 'Change your password'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {user.mustChangePassword
              ? 'You signed in with a password someone else set. Choose a new one that only you know before you continue.'
              : `Signed in as ${user.email}. Other devices signed in to this account will be signed out.`}
          </p>
        </div>
        <ChangePasswordForm canCancel={!user.mustChangePassword} />
      </div>
    </div>
  );
}
