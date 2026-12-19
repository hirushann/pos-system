import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 19100 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const GOOD_ORIGIN = 'https://pos.example.com';
const ESC = 0x1b;

let agent: ChildProcess;
let dir: string;
let outFile: string;

async function waitForAgent() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('print agent did not start');
}

const invoiceBytes = () => Uint8Array.from([ESC, 0x40, ...Buffer.from('Hello LQ-310\r\n'), 0x0c, ESC, 0x40]);

describe('print agent', () => {
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'print-agent-'));
    outFile = path.join(dir, 'job.bin');
    agent = spawn('node', ['scripts/print-agent.mjs'], {
      env: {
        ...process.env,
        PORT: String(PORT),
        // stands in for the real printer; PRINT_TARGET names the printer it was sent to
        PRINT_COMMAND: `cat > "${outFile}"; printf '%s' "$PRINT_TARGET" > "${outFile}.target"`,
        ALLOWED_ORIGINS: GOOD_ORIGIN,
        PRINTER_QUEUE: 'LQ310_RAW',
        PRINT_AGENT_CONFIG: path.join(dir, 'print-agent.config.json'),
      },
      stdio: 'ignore',
    });
    await waitForAgent();
  });

  afterAll(() => {
    agent?.kill();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers the health check', async () => {
    const r = await fetch(`${BASE}/health`, { headers: { Origin: GOOD_ORIGIN } });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
    expect(r.headers.get('access-control-allow-origin')).toBe(GOOD_ORIGIN);
  });

  it('answers the browser preflight, including Chrome local-network permission', async () => {
    const r = await fetch(`${BASE}/print`, {
      method: 'OPTIONS',
      headers: {
        Origin: GOOD_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe(GOOD_ORIGIN);
    expect(r.headers.get('access-control-allow-private-network')).toBe('true');
    expect(r.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('refuses other websites', async () => {
    const preflight = await fetch(`${BASE}/print`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.org', 'Access-Control-Request-Method': 'POST' },
    });
    expect(preflight.status).toBe(403);
    const post = await fetch(`${BASE}/print`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example.org', 'Content-Type': 'application/octet-stream' },
      body: invoiceBytes(),
    });
    expect(post.status).toBe(403);
    expect(existsSync(outFile)).toBe(false);
    const noOrigin = await fetch(`${BASE}/print`, { method: 'POST', body: invoiceBytes() });
    expect(noOrigin.status).toBe(403);
  });

  it('rejects data that is not an ESC/P invoice', async () => {
    const r = await fetch(`${BASE}/print`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: 'just some text',
    });
    expect(r.status).toBe(400);
    expect(existsSync(outFile)).toBe(false);
  });

  it('rejects oversized jobs', async () => {
    const big = new Uint8Array(300 * 1024);
    big[0] = ESC;
    big[1] = 0x40;
    const r = await fetch(`${BASE}/print`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: big,
    }).catch(() => null);
    // Either a clean 413 or the connection is closed early; never a successful print
    if (r) expect(r.status).toBe(413);
    expect(existsSync(outFile)).toBe(false);
  });

  it('hands the bytes to the printer command unchanged', async () => {
    const bytes = invoiceBytes();
    const r = await fetch(`${BASE}/print`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
    expect(Array.from(readFileSync(outFile))).toEqual(Array.from(bytes));
    expect(readFileSync(`${outFile}.target`, 'utf8')).toBe('LQ310_RAW');
  });

  it('refuses thermal jobs until a thermal printer is chosen', async () => {
    const r = await fetch(`${BASE}/print?to=thermal`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: invoiceBytes(),
    });
    expect(r.status).toBe(409);
    expect((await r.json()).error).toMatch(/no thermal printer/);
  });

  it('lists printers and saves the chosen thermal printer', async () => {
    const list = await fetch(`${BASE}/printers`, { headers: { Origin: GOOD_ORIGIN } });
    expect(list.status).toBe(200);
    expect((await list.json()).printers).toContain('TEST_PRINTER');

    const save = await fetch(`${BASE}/config`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ printers: { thermal: 'XP-80C' }, thermalOptions: { cols: 42, openDrawer: true, junk: 1 } }),
    });
    expect(save.status).toBe(200);
    const saved = JSON.parse(readFileSync(path.join(dir, 'print-agent.config.json'), 'utf8'));
    expect(saved.printers).toEqual({ thermal: 'XP-80C', invoice: 'LQ310_RAW' });
    expect(saved.thermalOptions).toEqual({ cols: 42, cut: true, openDrawer: true });

    const health = await (await fetch(`${BASE}/health`, { headers: { Origin: GOOD_ORIGIN } })).json();
    expect(health.printers.thermal).toBe('XP-80C');
    expect(health.thermalOptions).toEqual({ cols: 42, cut: true, openDrawer: true });
  });

  it('sends thermal jobs to the thermal printer', async () => {
    const bytes = Uint8Array.from([ESC, 0x40, ...Buffer.from('80mm bill\n'), 0x1d, 0x56, 66, 0]);
    const r = await fetch(`${BASE}/print?to=thermal`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
    expect(r.status).toBe(200);
    expect(Array.from(readFileSync(outFile))).toEqual(Array.from(bytes));
    expect(readFileSync(`${outFile}.target`, 'utf8')).toBe('XP-80C');
  });

  it('refuses other websites changing the printers', async () => {
    const r = await fetch(`${BASE}/config`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example.org', 'Content-Type': 'application/json' },
      body: JSON.stringify({ printers: { thermal: 'evil' } }),
    });
    expect(r.status).toBe(403);
  });

  it('rejects unknown printer kinds', async () => {
    const r = await fetch(`${BASE}/print?to=label`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: invoiceBytes(),
    });
    expect(r.status).toBe(400);
  });
});

describe('print agent with a network printer (tcp://host:9100)', () => {
  const port = 19700 + Math.floor(Math.random() * 200);
  const base = `http://127.0.0.1:${port}`;
  let tcpAgent: ChildProcess;
  let printer: import('node:net').Server;
  let received: Buffer = Buffer.alloc(0);
  let cfgDir: string;

  beforeAll(async () => {
    const net = await import('node:net');
    printer = net.createServer((socket) => {
      const chunks: Buffer[] = [];
      socket.on('data', (d) => chunks.push(d));
      socket.on('end', () => (received = Buffer.concat(chunks)));
    });
    await new Promise<void>((r) => printer.listen(0, '127.0.0.1', () => r()));
    const printerPort = (printer.address() as import('node:net').AddressInfo).port;
    cfgDir = mkdtempSync(path.join(tmpdir(), 'print-agent-tcp-'));
    const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), ALLOWED_ORIGINS: GOOD_ORIGIN, THERMAL_PRINTER: `tcp://127.0.0.1:${printerPort}`, PRINT_AGENT_CONFIG: path.join(cfgDir, 'c.json') };
    delete env.PRINT_COMMAND;
    tcpAgent = spawn('node', ['scripts/print-agent.mjs'], { env, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`${base}/health`)).ok) break;
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  afterAll(() => {
    tcpAgent?.kill();
    printer?.close();
    rmSync(cfgDir, { recursive: true, force: true });
  });

  it('sends the bytes over the network unchanged', async () => {
    const bytes = Uint8Array.from([ESC, 0x40, ...Buffer.from('network bill\n'), 0x1d, 0x56, 66, 0]);
    const r = await fetch(`${base}/print?to=thermal`, {
      method: 'POST',
      headers: { Origin: GOOD_ORIGIN, 'Content-Type': 'application/octet-stream' },
      body: bytes,
    });
    expect(r.status).toBe(200);
    for (let i = 0; i < 20 && received.length === 0; i++) await new Promise((res) => setTimeout(res, 50));
    expect(Array.from(received)).toEqual(Array.from(bytes));
  });
});
