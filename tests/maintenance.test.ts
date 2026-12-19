import { afterEach, describe, expect, it } from 'vitest';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

const flag = path.join(process.cwd(), '.maintenance');
const suspended = path.join(process.cwd(), '.suspended');
afterEach(() => {
  rmSync(flag, { force: true });
  rmSync(suspended, { force: true });
});

describe('maintenance mode', () => {
  it('shows a 503 page with the message while .maintenance exists, and escapes it', async () => {
    writeFileSync(flag, 'Back at 6 <b>pm</b>');
    const res = proxy(new NextRequest('http://localhost/dashboard'));
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('300');
    const html = await res.text();
    expect(html).toContain('Back at 6 &#60;b&#62;pm&#60;/b&#62;');
    expect(html).not.toContain('<b>pm</b>');
  });

  it('also blocks the login page and API routes', () => {
    writeFileSync(flag, '');
    expect(proxy(new NextRequest('http://localhost/login')).status).toBe(503);
    expect(proxy(new NextRequest('http://localhost/api/auth/get-session')).status).toBe(503);
  });

  it("lets the till app's service worker and manifest through, but not the till API", () => {
    writeFileSync(flag, '');
    expect(proxy(new NextRequest('http://localhost/sw.js')).status).toBe(200);
    expect(proxy(new NextRequest('http://localhost/manifest.webmanifest')).status).toBe(200);
    // The till treats this 503 as "no internet" and keeps billing offline
    expect(proxy(new NextRequest('http://localhost/api/offline/ping')).status).toBe(503);
  });

  it('sends the till API through without a login (it answers 401 itself, never a login redirect)', () => {
    const res = proxy(new NextRequest('http://localhost/api/offline/sync', { method: 'POST' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it('lets requests through once the file is gone', () => {
    const res = proxy(new NextRequest('http://localhost/login'));
    expect(res.status).toBe(200);
  });

  it('shows the hosting-expired page with escaped contact details, and it wins over maintenance', async () => {
    writeFileSync(flag, 'deploying');
    writeFileSync(suspended, 'Dayz Solutions <077 123 4567>');
    const res = proxy(new NextRequest('http://localhost/checkout'));
    expect(res.status).toBe(503);
    const html = await res.text();
    expect(html).toContain('Hosting trial period has expired');
    expect(html).toContain('Dayz Solutions &#60;077 123 4567&#62;');
    expect(html).not.toContain('deploying');
  });

  it('still serves the logo while blocked', () => {
    writeFileSync(suspended, '');
    expect(proxy(new NextRequest('http://localhost/logo-emblem.png')).status).toBe(200);
  });
});
