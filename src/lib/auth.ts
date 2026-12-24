import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import { logActivity } from './activity-log';
import { createAccessControl } from 'better-auth/plugins/access';
import { db } from '../db/index';
import * as authSchema from '../db/auth-schema';

const ac = createAccessControl({
  user: [
    'create',
    'list',
    'set-role',
    'ban',
    'impersonate',
    'delete',
    'set-password',
    'set-email',
    'get',
    'update',
  ],
  session: ['list', 'revoke', 'delete'],
});

const ownerRole = ac.newRole({
  user: [
    'create',
    'list',
    'set-role',
    'ban',
    'impersonate',
    'delete',
    'set-password',
    'set-email',
    'get',
    'update',
  ],
  session: ['list', 'revoke', 'delete'],
});

const cashierRole = ac.newRole({
  user: [],
  session: [],
});

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'mysql',
    schema: authSchema,
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
  },
  // Shared counter PCs: a login left open ends after 8 idle hours (use keeps extending it)
  session: {
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 15,
  },
  user: {
    additionalFields: {
      mustChangePassword: { type: 'boolean', required: false, defaultValue: false, input: false },
      isSuperAdmin: { type: 'boolean', required: false, defaultValue: false, input: false },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-out') {
        const current = await getSessionFromCtx(ctx).catch(() => null);
        if (current?.user) {
          await logActivity(
            { id: current.user.id, name: current.user.name, role: (current.user as { role?: string }).role },
            { action: 'auth.sign_out', area: 'signin', summary: 'Signed out' },
            requestIp(ctx.headers),
          );
        }
        return;
      }
      if (ctx.path.startsWith('/admin/')) await protectSuperAdmins(ctx);
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== '/sign-in/email') return;
      const ip = requestIp(ctx.headers);
      const signedIn = ctx.context.newSession?.user as { id: string; name: string; role?: string } | undefined;
      if (signedIn) {
        await logActivity(
          { id: signedIn.id, name: signedIn.name, role: signedIn.role },
          { action: 'auth.sign_in', area: 'signin', summary: 'Signed in' },
          ip,
        );
      } else {
        const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? '').trim().slice(0, 120);
        await logActivity(null, { action: 'auth.sign_in_failed', area: 'signin', summary: `Failed sign-in for ${email || '(no email)'}` }, ip);
      }
    }),
  },
  plugins: [
    admin({
      defaultRole: 'cashier',
      adminRoles: ['owner'],
      roles: {
        owner: ownerRole,
        cashier: cashierRole,
      },
    }),
  ],
});

function requestIp(h: Headers | undefined | null): string | null {
  const ip = h?.get('x-forwarded-for')?.split(',')[0]?.trim() || h?.get('x-real-ip') || null;
  return ip ? ip.slice(0, 64) : null;
}

/**
 * The super admin is the developer's login. The shop owner has the admin API (to manage
 * cashiers), so stop it reaching a super admin account or listing / impersonating users.
 */
async function protectSuperAdmins(ctx: Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]) {
  const caller = await getSessionFromCtx(ctx).catch(() => null);
  const callerIsSuper = !!(caller?.user as { isSuperAdmin?: boolean } | undefined)?.isSuperAdmin;
  if (callerIsSuper) return;
  if (ctx.path === '/admin/list-users' || ctx.path === '/admin/impersonate-user') {
    throw new APIError('FORBIDDEN', { message: 'Not allowed.' });
  }
  const targetId = (ctx.body as { userId?: unknown } | undefined)?.userId;
  if (typeof targetId !== 'string' || !targetId) return;
  const [target] = await db
    .select({ isSuperAdmin: authSchema.user.isSuperAdmin })
    .from(authSchema.user)
    .where(eq(authSchema.user.id, targetId));
  if (target?.isSuperAdmin) throw new APIError('FORBIDDEN', { message: 'This account cannot be changed here.' });
}

export type Session = typeof auth.$Infer.Session.session;
export type User = typeof auth.$Infer.Session.user;
