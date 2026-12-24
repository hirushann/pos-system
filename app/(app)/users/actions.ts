'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { auth } from '@/src/lib/auth';
import { requireOwner, requireSuperAdmin } from '@/src/lib/auth-guards';
import { getDbErrorKind, mapDatabaseError } from '@/src/lib/db-errors';
import { eq } from 'drizzle-orm';
import { db } from '@/src/db';
import { user } from '@/src/db/auth-schema';
import { logActivity } from '@/src/lib/activity-log';

async function staffName(userId: string) {
  const [row] = await db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, userId));
  return row ? `${row.name} (${row.email})` : userId;
}

/** The person must pick their own password at next login (the owner knows this one). */
async function requirePasswordChange(userId: string) {
  await db.update(user).set({ mustChangePassword: true }).where(eq(user.id, userId));
}

const createCashierSchema = z.object({
  /** Only the super admin may add an owner; the shop owner adds cashiers. */
  role: z.enum(['cashier', 'owner']).default('cashier'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.string().trim().email('Invalid email address').toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const toggleUserStatusSchema = z.object({
  userId: z.string().min(1, 'User ID is required'),
  banned: z.boolean(),
});

const resetPasswordSchema = z.object({
  userId: z.string().min(1, 'User ID is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters'),
});

export async function createCashierAction(formData: {
  name: string;
  email: string;
  password: string;
  role?: 'cashier' | 'owner';
}) {
  const reqHeaders = await headers();
  const { user: owner } = formData?.role === 'owner' ? await requireSuperAdmin() : await requireOwner();

  const validated = createCashierSchema.safeParse(formData);
  if (!validated.success) {
    return {
      success: false,
      error: validated.error.issues[0]?.message || 'Validation failed',
    };
  }

  const { name, email, password, role } = validated.data;

  try {
    const res = await auth.api.createUser({
      headers: reqHeaders,
      body: {
        name,
        email,
        password,
        role,
      },
    });
    await requirePasswordChange(res.user.id);
    await logActivity(owner, { action: 'staff.create', area: 'staff', entityId: res.user.id, summary: `Added ${role} ${name} (${email})` });

    revalidatePath('/users');
    return {
      success: true,
      user: res.user,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.toLowerCase().includes('already exists') || message.includes('ER_DUP_ENTRY') || getDbErrorKind(err) === 'unique') {
      return {
        success: false,
        error: 'A staff member with this email already exists.',
      };
    }
    return {
      success: false,
      error: mapDatabaseError(err, 'Failed to create cashier account.'),
    };
  }
}

export async function toggleUserStatusAction(params: {
  userId: string;
  banned: boolean;
}) {
  const reqHeaders = await headers();
  const { user: currentOwner } = await requireOwner();

  const validated = toggleUserStatusSchema.safeParse(params);
  if (!validated.success) {
    return {
      success: false,
      error: validated.error.issues[0]?.message || 'Validation failed',
    };
  }

  const { userId, banned } = validated.data;

  if (userId === currentOwner.id) {
    return {
      success: false,
      error: 'You cannot deactivate your own account.',
    };
  }

  try {
    if (banned) {
      await auth.api.banUser({
        headers: reqHeaders,
        body: {
          userId,
          banReason: 'Deactivated by store owner',
        },
      });
    } else {
      await auth.api.unbanUser({
        headers: reqHeaders,
        body: {
          userId,
        },
      });
    }
    await logActivity(currentOwner, {
      action: banned ? 'staff.deactivate' : 'staff.activate',
      area: 'staff',
      entityId: userId,
      summary: `${banned ? 'Deactivated' : 'Re-activated'} ${await staffName(userId)}`,
    });

    revalidatePath('/users');
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update user status.';
    return {
      success: false,
      error: message,
    };
  }
}

export async function resetPasswordAction(params: {
  userId: string;
  newPassword: string;
}) {
  const reqHeaders = await headers();
  const { user: owner } = await requireOwner();

  const validated = resetPasswordSchema.safeParse(params);
  if (!validated.success) {
    return {
      success: false,
      error: validated.error.issues[0]?.message || 'Validation failed',
    };
  }

  const { userId, newPassword } = validated.data;

  try {
    await auth.api.setUserPassword({
      headers: reqHeaders,
      body: {
        userId,
        newPassword,
      },
    });
    await requirePasswordChange(userId);
    // Sign them out everywhere, so an old login can't keep going on the previous password
    await auth.api.revokeUserSessions({ headers: reqHeaders, body: { userId } });
    await logActivity(owner, { action: 'staff.reset_password', area: 'staff', entityId: userId, summary: `Reset the password of ${await staffName(userId)}` });

    revalidatePath('/users');
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to reset password.';
    return {
      success: false,
      error: message,
    };
  }
}
