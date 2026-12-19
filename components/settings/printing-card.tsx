'use client';

import * as React from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, Printer, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { buildEscposBill } from '@/src/lib/escpos-bill';
import type { InvoiceTemplate } from '@/src/lib/invoice-template';
import type { ReceiptData } from '@/src/lib/sales-ops';
import {
  getPrintAgentStatus,
  listAgentPrinters,
  saveAgentConfig,
  sendToPrintAgent,
  type AgentStatus,
  type ThermalOptions,
} from '@/src/lib/print-agent-client';

const NONE = '__none__';

interface PrintingCardProps {
  shop: ReceiptData['shop'];
  template: InvoiceTemplate;
}

/** A short sample bill with this shop's header and footer. */
function testBill(shop: ReceiptData['shop']): ReceiptData {
  return {
    sale: {
      id: 0,
      receiptNumber: 'TEST',
      createdAt: new Date(),
      status: 'completed',
      subtotal: '1520.00',
      discount: '100.00',
      total: '1420.00',
      amountTendered: null,
      changeGiven: null,
      paymentMethod: 'cash',
      chequeNumber: null,
      customerName: null,
      customerPhone: null,
      vehicleNo: null,
      priceLevel: 'retail',
      customerBalanceAfter: null,
    },
    cashierName: 'Test',
    items: [
      { id: 1, productName: 'TEST PRINT - ALT REGULATOR', partNumber: '26214575', quantity: 1, unit: 'pcs', unitPrice: '1500.00', lineTotal: '1500.00' },
      { id: 2, productName: 'HORN CLIP', partNumber: 'SM284', quantity: 1, unit: 'pcs', unitPrice: '20.00', lineTotal: '20.00' },
    ],
    shop,
  };
}

/**
 * Settings > Printing: the print agent on THIS computer, which printer gets the 80 mm bills,
 * and how they print. Saved on the computer (each till has its own printer), not in the POS.
 */
export function PrintingCard({ shop, template }: PrintingCardProps) {
  const [status, setStatus] = React.useState<AgentStatus | null | undefined>(undefined);
  const [printers, setPrinters] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);

  const refresh = React.useCallback(async () => {
    setStatus(undefined);
    const s = await getPrintAgentStatus();
    setStatus(s);
    setPrinters(s ? await listAgentPrinters() : []);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await getPrintAgentStatus();
      if (cancelled) return;
      setStatus(s);
      if (s) {
        const list = await listAgentPrinters();
        if (!cancelled) setPrinters(list);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(update: { thermal?: string; thermalOptions?: Partial<ThermalOptions> }) {
    if (!status) return;
    setBusy(true);
    const res = await saveAgentConfig({
      printers: update.thermal !== undefined ? { thermal: update.thermal } : undefined,
      thermalOptions: update.thermalOptions,
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error || 'Could not save the printer settings');
      return;
    }
    setStatus({
      ...status,
      printers: { ...status.printers, ...(update.thermal !== undefined ? { thermal: update.thermal } : {}) },
      thermalOptions: { ...status.thermalOptions, ...update.thermalOptions },
    });
    toast.success('Printer settings saved on this computer');
  }

  async function printTest() {
    if (!status) return;
    setBusy(true);
    const { bytes } = buildEscposBill(testBill(shop), template, status.thermalOptions);
    const res = await sendToPrintAgent(bytes, 'thermal');
    setBusy(false);
    if (res.ok) toast.success(`Test bill sent to ${status.printers.thermal}`);
    else toast.error(res.error || 'The test bill did not print');
  }

  return (
    <Card className="shadow-xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <Printer className="h-4 w-4 text-primary" />
          Printing (this computer)
        </CardTitle>
        <CardDescription className="text-xs">
          Print 80 mm bills straight to the thermal printer, with no print dialog, through the POS print agent
          installed on this computer. Each till computer has its own printer setting.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {status === undefined && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Looking for the print agent on this computer...
          </p>
        )}

        {status === null && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm space-y-2">
            <p className="flex items-center gap-2 font-semibold">
              <XCircle className="h-4 w-4 text-amber-600" /> Print agent not found on this computer
            </p>
            <p className="text-muted-foreground">
              Bills print through the browser&apos;s print dialog until it is installed. To install it, run{' '}
              <code className="rounded bg-muted px-1">scripts/print-agent/install-windows.ps1</code> (Windows) or{' '}
              <code className="rounded bg-muted px-1">install-mac.sh</code> (Mac) on this computer with this website&apos;s
              address. If it is installed, allow this website to reach devices on the local network when the browser asks.
            </p>
            <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={refresh}>
              <RefreshCw className="h-3.5 w-3.5" /> Check again
            </Button>
          </div>
        )}

        {status && (
          <>
            <p className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Print agent is running on this computer
            </p>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Thermal printer (80 mm bills)
              </Label>
              <Select
                value={status.printers.thermal || NONE}
                onValueChange={(v) => save({ thermal: v === NONE ? '' : v })}
                disabled={busy}
              >
                <SelectTrigger className="h-10">
                  <SelectValue placeholder="Choose the printer" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not set: use the browser print dialog</SelectItem>
                  {[...new Set([...printers, ...(status.printers.thermal ? [status.printers.thermal] : [])])].map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                A network printer can be typed into the agent settings file as tcp://192.168.1.50:9100.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Characters per line</Label>
                <Select
                  value={String(status.thermalOptions.cols)}
                  onValueChange={(v) => save({ thermalOptions: { cols: Number(v) } })}
                  disabled={busy}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="48">48 (most 80 mm printers)</SelectItem>
                    <SelectItem value="42">42 (if lines wrap or cut off)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <span>Cut paper after each bill</span>
                <Switch
                  checked={status.thermalOptions.cut}
                  onCheckedChange={(v) => save({ thermalOptions: { cut: v } })}
                  disabled={busy}
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <span>Open cash drawer on cash sales</span>
                <Switch
                  checked={status.thermalOptions.openDrawer}
                  onCheckedChange={(v) => save({ thermalOptions: { openDrawer: v } })}
                  disabled={busy}
                />
              </label>
            </div>

            <Button
              type="button"
              variant="outline"
              className="gap-2"
              onClick={printTest}
              disabled={busy || !status.printers.thermal}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
              Print a test bill
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
