import { buildEscposBill } from '@/src/lib/escpos-bill';
import { getPrintAgentStatus, sendToPrintAgent } from '@/src/lib/print-agent-client';
import type { InvoiceTemplate } from '@/src/lib/invoice-template';
import type { ReceiptData } from '@/src/lib/sales-ops';

export type DirectPrintResult =
  /** Printed by the thermal printer through the print agent: no dialog needed. */
  | { kind: 'printed'; printer: string }
  /** No agent or no thermal printer chosen on this computer: use the browser's print. */
  | { kind: 'unavailable' }
  /** The agent tried and the printer failed: use the browser's print, and say why. */
  | { kind: 'failed'; error: string };

/**
 * Sends an 80 mm bill straight to this computer's thermal printer through the print agent.
 * Never throws: anything but 'printed' means the caller should fall back to window.print(),
 * so a bill is never left unprinted.
 */
export async function printBillDirect(
  data: ReceiptData,
  template: InvoiceTemplate,
  flags: { isReprint?: boolean } = {},
): Promise<DirectPrintResult> {
  try {
    const status = await getPrintAgentStatus(1500);
    if (!status || !status.printers.thermal) return { kind: 'unavailable' };
    const { bytes } = buildEscposBill(data, template, status.thermalOptions, flags);
    const res = await sendToPrintAgent(bytes, 'thermal');
    if (res.ok) return { kind: 'printed', printer: status.printers.thermal };
    return { kind: 'failed', error: res.error || 'The printer did not print' };
  } catch (e) {
    return { kind: 'failed', error: e instanceof Error ? e.message : 'The printer did not print' };
  }
}
