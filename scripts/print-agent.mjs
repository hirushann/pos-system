#!/usr/bin/env node
/**
 * Print agent: lets the POS website print straight to the shop's printers, with no print
 * dialog. It runs on the shop computer, listens on 127.0.0.1 only, and passes the bytes
 * the POS builds to the printer UNCHANGED ("raw"), so the printer draws the text with its
 * own sharp built-in fonts:
 *   - "thermal": the 80 mm bill as ESC/POS (src/lib/escpos-bill.ts), with auto-cut
 *   - "invoice": the fan-fold invoice as ESC/P for a dot-matrix printer (src/lib/escp-invoice.ts)
 *
 * Works on Windows (Windows print spooler, RAW), macOS / Linux (CUPS `lp -o raw`), and
 * network printers addressed as tcp://192.168.1.50:9100 (raw port 9100) on any system.
 *
 * Install as a background service that starts with the computer:
 *   Windows:  scripts/print-agent/install-windows.ps1
 *   macOS:    scripts/print-agent/install-mac.sh
 * Or run by hand:  node scripts/print-agent.mjs
 *
 * Settings come from print-agent.config.json next to this file (written by the installers
 * and by Settings > Printing in the POS), overridden by environment variables:
 *   ALLOWED_ORIGINS   comma-separated POS website addresses allowed to print   [http://localhost:3000]
 *   PORT              port to listen on, localhost only                       [9101]
 *   PRINTER_QUEUE     printer for "invoice" jobs (dot matrix)
 *   THERMAL_PRINTER   printer for "thermal" jobs (80 mm bills)
 *   PRINT_AGENT_CONFIG  path of the config file
 *   PRINT_COMMAND     (testing) shell command that receives the bytes on stdin instead of
 *                     printing; PRINT_TARGET in its environment names the printer
 *
 * Safety: listens on 127.0.0.1 only, answers only the allowed website addresses, and only
 * accepts print data that starts with the printer reset code (ESC @) that the POS sends.
 */
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VERSION = 2;
const MAX_BYTES = 256 * 1024;
const PRINT_TIMEOUT_MS = 30_000;
const KINDS = ['thermal', 'invoice'];
const here = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.PRINT_AGENT_CONFIG || path.join(here, 'print-agent.config.json');
const PRINT_COMMAND = process.env.PRINT_COMMAND || '';

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

function readConfigFile() {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

const fileConfig = readConfigFile();
const config = {
  port: Number(process.env.PORT || fileConfig.port || 9101),
  allowedOrigins: (process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',')
    : fileConfig.allowedOrigins || ['http://localhost:3000']
  )
    .map((s) => String(s).trim().replace(/\/+$/, ''))
    .filter(Boolean),
  printers: {
    thermal: process.env.THERMAL_PRINTER || fileConfig.printers?.thermal || '',
    invoice: process.env.PRINTER_QUEUE || fileConfig.printers?.invoice || '',
  },
  // How the POS builds 80 mm bills for this computer's thermal printer
  thermalOptions: cleanThermalOptions(fileConfig.thermalOptions),
};

/** Characters per line (48 on most 80 mm printers, 42 on some), auto-cut, cash drawer. */
function cleanThermalOptions(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const cols = Number(o.cols);
  return {
    cols: Number.isInteger(cols) && cols >= 32 && cols <= 64 ? cols : 48,
    cut: o.cut !== false,
    openDrawer: o.openDrawer === true,
  };
}

/** Saves the chosen printers (and keeps everything else in the file). */
function saveConfig() {
  const current = readConfigFile();
  const next = {
    ...current,
    port: config.port,
    allowedOrigins: current.allowedOrigins ?? config.allowedOrigins,
    printers: config.printers,
    thermalOptions: config.thermalOptions,
  };
  writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

function run(command, args, { input, shell = false, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell, env: env ? { ...process.env, ...env } : process.env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('the printer did not answer in time'));
    }, PRINT_TIMEOUT_MS);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
    });
    child.stdin.on('error', () => {}); // a command that exits early closes the pipe
    child.stdin.end(input);
  });
}

/** Network printer on its raw port (usually 9100). */
function printTcp(target, data) {
  const { hostname, port } = new URL(target);
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: hostname, port: Number(port || 9100) });
    socket.setTimeout(PRINT_TIMEOUT_MS);
    socket.on('connect', () => socket.end(data));
    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error(`no answer from ${hostname}:${port || 9100}`));
    });
    socket.on('error', (e) => reject(new Error(`cannot reach ${hostname}:${port || 9100} (${e.code || e.message})`)));
    socket.on('close', (hadError) => {
      if (!hadError) resolve('');
    });
  });
}

// Windows: send RAW bytes through the print spooler (winspool.drv), no extra software needed
const WINDOWS_RAW_PRINT = `
param([string]$Printer, [string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class PosRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string name, out IntPtr h, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] buf, int count, out int written);
  public static void Send(string printer, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero))
      throw new Exception("Cannot open printer '" + printer + "' (Windows error " + Marshal.GetLastWin32Error() + ")");
    try {
      DOCINFO info = new DOCINFO(); info.pDocName = "POS print"; info.pDataType = "RAW";
      if (StartDocPrinter(h, 1, info) == 0)
        throw new Exception("The printer refused the job (Windows error " + Marshal.GetLastWin32Error() + ")");
      try {
        StartPagePrinter(h);
        int written;
        if (!WritePrinter(h, data, data.Length, out written) || written != data.Length)
          throw new Exception("Writing to the printer failed (Windows error " + Marshal.GetLastWin32Error() + ")");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@
[PosRawPrinter]::Send($Printer, [System.IO.File]::ReadAllBytes($File))
`;

async function printWindows(printer, data) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pos-print-'));
  try {
    const script = path.join(dir, 'print.ps1');
    const file = path.join(dir, 'job.bin');
    writeFileSync(script, WINDOWS_RAW_PRINT);
    writeFileSync(file, data);
    return await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Printer', printer, '-File', file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function printRaw(target, data) {
  if (PRINT_COMMAND) return run(PRINT_COMMAND, [], { input: data, shell: true, env: { PRINT_TARGET: target } });
  if (/^tcp:\/\//i.test(target)) return printTcp(target, data);
  if (process.platform === 'win32') return printWindows(target, data);
  return run('lp', ['-d', target, '-o', 'raw'], { input: data });
}

// One job at a time, so two bills can never interleave on the paper
let queue = Promise.resolve();
function enqueue(job) {
  const result = queue.then(job, job);
  queue = result.catch(() => {});
  return result;
}

async function listPrinters() {
  if (PRINT_COMMAND) return ['TEST_PRINTER'];
  try {
    if (process.platform === 'win32') {
      const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name']);
      return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }
    const out = await run('lpstat', ['-e']);
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    // Chrome asks permission for public websites to reach a local program
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function send(res, status, body, origin) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...(origin ? corsHeaders(origin) : {}) });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  const origin = (req.headers.origin || '').replace(/\/+$/, '');
  const allowed = config.allowedOrigins.includes(origin);
  const url = new URL(req.url || '/', 'http://127.0.0.1');

  // Health check: also fine without an Origin header (e.g. curl)
  if (req.method === 'GET' && url.pathname === '/health') {
    if (origin && !allowed) return send(res, 403, { ok: false, error: 'origin not allowed' });
    return send(
      res,
      200,
      {
        ok: true,
        version: VERSION,
        platform: process.platform,
        printers: config.printers,
        thermalOptions: config.thermalOptions,
        queue: config.printers.invoice || null,
      },
      allowed ? origin : '',
    );
  }

  if (!allowed) return send(res, 403, { ok: false, error: 'origin not allowed' });

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin));
    return res.end();
  }

  if (req.method === 'GET' && url.pathname === '/printers') {
    return send(res, 200, { ok: true, printers: await listPrinters(), chosen: config.printers }, origin);
  }

  // Settings > Printing: choose which printer gets which kind of job
  if (req.method === 'POST' && url.pathname === '/config') {
    const body = await readBody(req);
    let parsed;
    try {
      parsed = JSON.parse(body?.toString('utf8') || '{}');
    } catch {
      return send(res, 400, { ok: false, error: 'invalid JSON' }, origin);
    }
    for (const kind of KINDS) {
      const value = parsed?.printers?.[kind];
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length > 200) return send(res, 400, { ok: false, error: `invalid ${kind} printer` }, origin);
      config.printers[kind] = value.trim();
    }
    if (parsed?.thermalOptions !== undefined) {
      config.thermalOptions = cleanThermalOptions({ ...config.thermalOptions, ...parsed.thermalOptions });
    }
    try {
      saveConfig();
    } catch (e) {
      return send(res, 500, { ok: false, error: `could not save settings: ${e.message}` }, origin);
    }
    return send(res, 200, { ok: true, printers: config.printers, thermalOptions: config.thermalOptions }, origin);
  }

  if (req.method === 'POST' && url.pathname === '/print') {
    const kind = url.searchParams.get('to') || 'invoice';
    if (!KINDS.includes(kind)) return send(res, 400, { ok: false, error: `unknown printer "${kind}"` }, origin);
    const target = config.printers[kind];
    if (!target) return send(res, 409, { ok: false, error: `no ${kind} printer chosen yet (Settings > Printing)` }, origin);

    const data = await readBody(req);
    if (!data) return send(res, 413, { ok: false, error: 'too large' }, origin);
    if (data.length < 3 || data[0] !== 0x1b || data[1] !== 0x40) {
      return send(res, 400, { ok: false, error: 'not printer data from the POS' }, origin);
    }
    try {
      const output = await enqueue(() => printRaw(target, data));
      console.log(`${new Date().toISOString()} ${kind}: printed ${data.length} bytes on ${target}${output ? ` (${output})` : ''}`);
      return send(res, 200, { ok: true, output }, origin);
    } catch (err) {
      console.error(`${new Date().toISOString()} ${kind}: print failed on ${target}:`, err.message);
      return send(res, 500, { ok: false, error: err.message }, origin);
    }
  }

  return send(res, 404, { ok: false, error: 'not found' }, origin);
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${config.port} is already in use: is the print agent already running?` : e.message);
  process.exit(1);
});

server.listen(config.port, '127.0.0.1', () => {
  console.log(`POS print agent v${VERSION} listening on http://127.0.0.1:${config.port}`);
  console.log(`  thermal printer : ${config.printers.thermal || '(not chosen yet)'}`);
  console.log(`  invoice printer : ${config.printers.invoice || '(not chosen yet)'}`);
  console.log(`  allowed sites   : ${config.allowedOrigins.join(', ')}`);
  console.log(`  settings file   : ${existsSync(CONFIG_PATH) ? CONFIG_PATH : `${CONFIG_PATH} (not created yet)`}`);
});
