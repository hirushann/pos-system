import { NextResponse } from 'next/server';
import { getSessionContext, type AuthContext } from '@/src/lib/auth-guards';

/**
 * The signed-in user for the offline till's API routes. Answers 401 JSON (never a redirect
 * to /login), so the till can tell "signed out" apart from "no internet".
 */
export async function offlineApiUser(): Promise<AuthContext['user'] | NextResponse> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.user.banned) {
    return NextResponse.json({ ok: false, error: 'signed_out' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  return ctx.user;
}

export const noStore = { 'Cache-Control': 'no-store' };
