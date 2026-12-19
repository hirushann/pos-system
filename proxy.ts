import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Two switch files, checked on every request so no rebuild or restart is needed:
//   .maintenance  `npm run down` / `npm run up`        -> "back soon" page (text = optional message)
//   .suspended    `npm run suspend` / `npm run activate` -> "hosting trial expired" page (text = contact details)
const ROOT = process.cwd();
const MAINTENANCE_FILE = path.join(ROOT, '.maintenance');
const SUSPENDED_FILE = path.join(ROOT, '.suspended');

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const PAGE_STYLE = `*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#0f172a;background:radial-gradient(1200px 600px at 50% -10%,#dbeafe,transparent),#f8fafc}.card{width:100%;max-width:30rem;background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:40px 32px;text-align:center;box-shadow:0 20px 50px -20px rgba(15,23,42,.25)}.logo{width:72px;height:72px;object-fit:contain;margin:0 auto 20px;display:block}.icon{width:56px;height:56px;margin:0 auto 18px;border-radius:50%;display:grid;place-items:center;background:#fef3c7;color:#b45309}.icon svg{width:28px;height:28px}h1{font-size:1.5rem;line-height:1.25;margin:0 0 10px}p{color:#475569;line-height:1.6;margin:8px 0}.contact{margin:22px 0 4px;padding:14px 16px;border-radius:12px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a;font-weight:600;white-space:pre-line}.small{font-size:.8rem;color:#94a3b8;margin-top:22px}@media(prefers-color-scheme:dark){body{background:radial-gradient(1200px 600px at 50% -10%,#1e293b,transparent),#020617;color:#f1f5f9}.card{background:#0f172a;border-color:#1e293b}p{color:#94a3b8}.contact{background:#172554;border-color:#1e3a8a;color:#bfdbfe}.icon{background:#451a03;color:#fbbf24}.small{color:#64748b}}`;

const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const ICON_WRENCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0 5 5L21 17l-4 4-5.7-1.3a4 4 0 0 0-5-5L3 8l4-4z"/></svg>';

function page(title: string, icon: string, body: string, status: number, retryAfter?: string): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>${PAGE_STYLE}</style></head><body><main class="card"><img class="logo" src="/logo-emblem.png" alt="" onerror="this.remove()"><div class="icon">${icon}</div>${body}</main></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
    },
  });
}

const readFlag = (file: string) => readFileSync(file, 'utf8').trim().slice(0, 300);

function maintenanceResponse(): NextResponse {
  const message = readFlag(MAINTENANCE_FILE);
  return page(
    'Down for maintenance',
    ICON_WRENCH,
    `<h1>We&rsquo;ll be right back</h1><p>The system is down for maintenance.</p>${message ? `<p><strong>${escapeHtml(message)}</strong></p>` : ''}<p>Please try again in a little while.</p>`,
    503,
    '300',
  );
}

function suspendedResponse(): NextResponse {
  const contact = readFlag(SUSPENDED_FILE);
  return page(
    'Hosting trial expired',
    ICON_CLOCK,
    `<h1>Hosting trial period has expired</h1><p>This system was running on a trial hosting plan, and the trial has now ended.</p><p>To continue using it, please contact your <strong>hosting partner</strong> or <strong>system administrator</strong> to reactivate the service.</p>${contact ? `<div class="contact">${escapeHtml(contact)}</div>` : ''}<p class="small">Service is temporarily unavailable.</p>`,
    503,
  );
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const suspended = existsSync(SUSPENDED_FILE);
  if (suspended || existsSync(MAINTENANCE_FILE)) {
    if (pathname === '/logo-emblem.png') return NextResponse.next(); // the logo on the page above
    // The till app itself stays installable/updatable; while this page is up the till bills offline
    if (pathname === '/sw.js' || pathname === '/manifest.webmanifest') return NextResponse.next();
    return suspended ? suspendedResponse() : maintenanceResponse();
  }

  const sessionCookie =
    request.cookies.get('better-auth.session_token') ||
    request.cookies.get('__Secure-better-auth.session_token');

  // Ignore API auth routes, internal Next.js assets, and public files
  if (
    pathname.startsWith('/api/auth') ||
    pathname === '/api/logo' || // shown on the login page
    pathname.startsWith('/api/offline/') || // the till's sync API answers 401 JSON itself, never a login page
    pathname.startsWith('/_next') ||
    pathname.includes('.')
  ) {
    return NextResponse.next();
  }

  // Allow login page through (session validity and redirects are handled inside the login page)
  if (pathname === '/login') {
    return NextResponse.next();
  }

  // Protect application routes: if no session cookie, redirect to /login
  if (!sessionCookie) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
