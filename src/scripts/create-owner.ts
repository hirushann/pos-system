import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { auth } from '../lib/auth';
import { db, closeDb } from '../db';
import { user, account, session } from '../db/auth-schema';

function parseArgs(args: string[]): { email?: string; name?: string; superAdmin?: boolean } {
  const result: { email?: string; name?: string; superAdmin?: boolean } = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--email' || arg === '-e') {
      result.email = args[i + 1];
      i++;
    } else if (arg === '--super-admin') {
      // npm run create-superadmin: the developer's hidden login that can read the activity log
      result.superAdmin = true;
    } else if (arg === '--name' || arg === '-n') {
      result.name = args[i + 1];
      i++;
    }
  }
  return result;
}

function generatePassword(length = 16): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*';
  let pwd = '';
  for (let i = 0; i < length; i++) {
    pwd += chars.charAt(crypto.randomInt(chars.length));
  }
  return pwd;
}

async function main() {
  const args = process.argv.slice(2);
  const { email, name, superAdmin } = parseArgs(args);
  const kind = superAdmin ? 'Super admin' : 'Owner';

  if (!email || !name) {
    console.error('Error: Both --email and --name are required.');
    console.error('Usage: npm run create-owner -- --email <email> --name <name>');
    console.error('   or: npm run create-superadmin -- --email <email> --name <name>');
    process.exit(1);
  }

  const trimmedEmail = email.trim().toLowerCase();
  const trimmedName = name.trim();
  const password = generatePassword(16);

  try {
    const existing = await db
      .select()
      .from(user)
      .where(eq(user.email, trimmedEmail))
      .limit(1);

    if (existing.length > 0) {
      const existingUser = existing[0];
      const authCtx = await auth.$context;
      const hashedPassword = await authCtx.password.hash(password);

      await db
        .update(account)
        .set({
          password: hashedPassword,
          updatedAt: new Date(),
        })
        .where(eq(account.userId, existingUser.id));

      await db
        .update(user)
        .set({
          name: trimmedName,
          role: 'owner',
          banned: false,
          banReason: null,
          banExpires: null,
          mustChangePassword: true,
          ...(superAdmin && { isSuperAdmin: true }),
          updatedAt: new Date(),
        })
        .where(eq(user.id, existingUser.id));

      // A reset signs the owner out everywhere
      await db.delete(session).where(eq(session.userId, existingUser.id));

      console.log('\n========================================');
      console.log(`✓ ${kind} account updated with new password!`);
      console.log('========================================');
      console.log(`ID:       ${existingUser.id}`);
      console.log(`Name:     ${trimmedName}`);
      console.log(`Email:    ${existingUser.email}`);
      console.log(`Role:     owner${superAdmin ? ' (super admin: sees the activity log, hidden from Staff)' : ''}`);
      console.log('----------------------------------------');
      console.log(`Password: ${password}`);
      console.log('----------------------------------------');
      console.log('Important: Copy this password now. It will not be shown again.');
      console.log('The owner will be asked to choose a new password at first sign-in.\n');
      return;
    }

    const result = await auth.api.createUser({
      body: {
        name: trimmedName,
        email: trimmedEmail,
        password,
        role: 'owner',
      },
    });
    await db
      .update(user)
      .set({ mustChangePassword: true, ...(superAdmin && { isSuperAdmin: true }) })
      .where(eq(user.id, result.user.id));

    console.log('\n========================================');
    console.log(`✓ ${kind} account successfully created!`);
    console.log('========================================');
    console.log(`ID:       ${result.user.id}`);
    console.log(`Name:     ${result.user.name}`);
    console.log(`Email:    ${result.user.email}`);
    console.log(`Role:     ${result.user.role}${superAdmin ? ' (super admin: sees the activity log, hidden from Staff)' : ''}`);
    console.log('----------------------------------------');
    console.log(`Password: ${password}`);
    console.log('----------------------------------------');
    console.log('Important: Copy this password now. It will not be shown again.');
    console.log('The owner will be asked to choose a new password at first sign-in.\n');
  } catch (error: unknown) {
    console.error('Failed to create owner account:', error);
    process.exit(1);
  } finally {
    await closeDb();
  }
}

main();
