import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

/** Connectivity check for the offline till: any answer means the server is reachable. */
export function GET() {
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export function HEAD() {
  return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
