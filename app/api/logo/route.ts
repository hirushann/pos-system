import { NextRequest, NextResponse } from 'next/server';
import { getStoredLogo } from '@/src/data/shop';
import { DEFAULT_LOGOS, type LogoFallback } from '@/src/lib/logo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public on purpose: the login page shows the logo before anyone signs in
export async function GET(request: NextRequest) {
  const logo = await getStoredLogo();

  if (!logo) {
    const name = request.nextUrl.searchParams.get('fallback');
    const fallback = name && name in DEFAULT_LOGOS ? (name as LogoFallback) : 'emblem';
    return NextResponse.redirect(new URL(DEFAULT_LOGOS[fallback], request.url), {
      headers: { 'Cache-Control': 'no-cache' },
    });
  }

  const etag = `"${logo.updatedAt.getTime()}"`;
  const headers = {
    'Content-Type': logo.type,
    // Browsers check back each time, so a new logo shows on the next page load
    'Cache-Control': 'no-cache',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };

  if (request.headers.get('if-none-match') === etag) {
    return new NextResponse(null, { status: 304, headers });
  }
  return new NextResponse(new Uint8Array(logo.bytes), { headers });
}
