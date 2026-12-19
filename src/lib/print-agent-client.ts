/**
 * Browser side of the print agent (scripts/print-agent.mjs), which runs on the shop
 * computer and passes printer bytes to the printers unchanged: ESC/POS 80 mm bills to
 * the thermal printer, ESC/P invoices to the dot-matrix printer. No print dialog.
 */
export const PRINT_AGENT_URL = process.env.NEXT_PUBLIC_PRINT_AGENT_URL || 'http://127.0.0.1:9101';

export type PrinterKind = 'thermal' | 'invoice';

export interface ThermalOptions {
  /** Characters per line: 48 on most 80 mm printers, 42 on some. */
  cols: number;
  cut: boolean;
  openDrawer: boolean;
}

export interface AgentStatus {
  ok: true;
  version: number;
  platform: string;
  printers: Record<PrinterKind, string>;
  thermalOptions: ThermalOptions;
}

export const DEFAULT_THERMAL_OPTIONS: ThermalOptions = { cols: 48, cut: true, openDrawer: false };

/** The agent's status, or null when it isn't running or doesn't allow this website. */
export async function getPrintAgentStatus(timeoutMs = 2500): Promise<AgentStatus | null> {
  try {
    const res = await fetch(`${PRINT_AGENT_URL}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<AgentStatus>;
    if (!body.ok) return null;
    return {
      ok: true,
      version: body.version ?? 1,
      platform: body.platform ?? 'unknown',
      printers: { thermal: body.printers?.thermal ?? '', invoice: body.printers?.invoice ?? '' },
      thermalOptions: { ...DEFAULT_THERMAL_OPTIONS, ...body.thermalOptions },
    };
  } catch {
    return null;
  }
}

/** True when the print agent is running and allows this website. */
export async function checkPrintAgent(): Promise<boolean> {
  return (await getPrintAgentStatus()) !== null;
}

/** Printers installed on the shop computer (as the agent sees them). */
export async function listAgentPrinters(): Promise<string[]> {
  try {
    const res = await fetch(`${PRINT_AGENT_URL}/printers`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const body = (await res.json()) as { printers?: string[] };
    return body.printers ?? [];
  } catch {
    return [];
  }
}

/** Saves which printer takes which kind of job, and the thermal options, on the shop computer. */
export async function saveAgentConfig(update: {
  printers?: Partial<Record<PrinterKind, string>>;
  thermalOptions?: Partial<ThermalOptions>;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${PRINT_AGENT_URL}/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: body.error || `Print agent answered ${res.status}` };
  } catch {
    return { ok: false, error: 'Could not reach the print agent on this computer.' };
  }
}

export async function sendToPrintAgent(
  bytes: Uint8Array,
  to: PrinterKind = 'invoice',
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`${PRINT_AGENT_URL}/print?to=${to}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes as BodyInit,
      signal: AbortSignal.timeout(35000),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: body.error || `Print agent answered ${res.status}` };
  } catch {
    return { ok: false, error: 'Could not reach the print agent on this computer.' };
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
