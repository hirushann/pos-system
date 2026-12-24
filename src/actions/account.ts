'use server';

import { logActivity } from '@/src/lib/activity-log';
import { headers } from 'next/headers';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { auth } from '@/src/lib/auth';
import { requireSession } from '@/src/lib/auth-guards';
import { db } from '@/src/db';
import { user } from '@/src/db/auth-schema';

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z
      .string()
      .min(8, 'The new password must be at least 8 characters')
      .max(128, 'The new password is too long'),
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'The two new passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: 'Choose a password different from the current one',
    path: ['newPassword'],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** The signed-in person changes their own password; their other logins are signed out. */
export async function changeOwnPassword(
  input: ChangePasswordInput,
): Promise<{ success: boolean; error?: string }> {
  // requireSession, not requireUser: this is how someone with a forced change gets through
  const { user: me } = await requireSession();

  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message || 'Invalid input' };
  }

  const reqHeaders = await headers();
  try {
    await auth.api.changePassword({
      headers: reqHeaders,
      body: { currentPassword: parsed.data.currentPassword, newPassword: parsed.data.newPassword },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    if (/invalid password/i.test(message)) {
      return { success: false, error: 'Your current password is not correct.' };
    }
    return { success: false, error: 'Could not change the password. Please try again.' };
  }

  // Keep this login, end the others (e.g. a counter PC still signed in on the old password)
  await auth.api.revokeOtherSessions({ headers: reqHeaders });
  await db.update(user).set({ mustChangePassword: false }).where(eq(user.id, me.id));
  await logActivity(me, { action: 'staff.change_own_password', area: 'staff', entityId: me.id, summary: 'Changed their own password' });

  return { success: true };
}
