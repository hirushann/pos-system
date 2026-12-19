'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2, Store, Receipt, Percent, Save, ImageIcon, Upload, Trash2, FileText, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  MAX_HEADER_LINES,
  PAPER_SIZES,
  type InvoiceTemplate,
  type PaperSizeId,
} from '@/src/lib/invoice-template';
import { updateSettings, uploadLogo, removeLogo, type SettingsData } from '@/src/actions/settings';
import { logoUrl } from '@/src/lib/logo';
import { InvoicePreview } from '@/components/settings/invoice-preview';
import { PrintingCard } from '@/components/settings/printing-card';

interface SettingsFormProps {
  initialData: SettingsData;
}

export function SettingsForm({ initialData }: SettingsFormProps) {
  const router = useRouter();
  const [shopName, setShopName] = React.useState(initialData.shopName);
  const [address, setAddress] = React.useState(initialData.address || '');
  const [phone, setPhone] = React.useState(initialData.phone || '');
  const [receiptFooter, setReceiptFooter] = React.useState(initialData.receiptFooter || '');
  const [cashierMaxDiscountPct, setCashierMaxDiscountPct] = React.useState(
    initialData.cashierMaxDiscountPct,
  );
  const [garageDiscountPct, setGarageDiscountPct] = React.useState(initialData.garageDiscountPct);
  const [wholesaleDiscountPct, setWholesaleDiscountPct] = React.useState(initialData.wholesaleDiscountPct);
  const [invoiceTemplate, setInvoiceTemplate] = React.useState<InvoiceTemplate>(initialData.invoiceTemplate);
  const setTemplate = (patch: Partial<InvoiceTemplate>) => setInvoiceTemplate((t) => ({ ...t, ...patch }));
  // Logo picked in the Company Logo card but not uploaded yet, shown in the preview too
  const [pickedLogo, setPickedLogo] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setFieldErrors({});

    try {
      const res = await updateSettings({
        shopName,
        address: address || null,
        phone: phone || null,
        receiptFooter: receiptFooter || null,
        cashierMaxDiscountPct,
        garageDiscountPct,
        wholesaleDiscountPct,
        invoiceTemplate,
      });

      if (!res.success) {
        if (res.fieldErrors) {
          setFieldErrors(res.fieldErrors);
        }
        toast.error(res.error || 'Failed to update settings');
        return;
      }

      toast.success(res.message || 'Store settings updated successfully');
      router.refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'An unexpected error occurred';
      toast.error(msg);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form onSubmit={handleSubmit} className="space-y-6 min-w-0">
        {/* Store Identity */}
        <Card className="shadow-xs">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Store className="h-5 w-5 text-primary" />
              Shop Identity & Contact
            </CardTitle>
            <CardDescription className="text-xs">
              These details appear on printed invoices, receipt headers, and customer records.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="shopName"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Shop Name <span className="text-destructive">*</span>
              </label>
              <Input
                id="shopName"
                name="shopName"
                required
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                placeholder="Your Shop Name (Pvt) Ltd"
                className="h-10 focus-visible:ring-2 focus-visible:ring-ring"
                disabled={isSaving}
              />
              {fieldErrors.shopName && (
                <p className="text-xs text-destructive">{fieldErrors.shopName}</p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="phone"
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Phone Number
                </label>
                <Input
                  id="phone"
                  name="phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="077 123 4567"
                  className="h-10 focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={isSaving}
                />
                {fieldErrors.phone && (
                  <p className="text-xs text-destructive">{fieldErrors.phone}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="address"
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Physical Address
                </label>
                <Input
                  id="address"
                  name="address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="No. 12, Main Street, Colombo"
                  className="h-10 focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={isSaving}
                />
                {fieldErrors.address && (
                  <p className="text-xs text-destructive">{fieldErrors.address}</p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <LogoCard preview={pickedLogo} setPreview={setPickedLogo} />

        {/* POS & Discounts Policy */}
        <Card className="shadow-xs">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Percent className="h-5 w-5 text-primary" />
              Checkout & Discount Policies
            </CardTitle>
            <CardDescription className="text-xs">
              Control the maximum discount percentages cashiers are authorized to grant during checkout.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5 max-w-sm">
              <label
                htmlFor="cashierMaxDiscountPct"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Cashier Maximum Discount (%) <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <Input
                  id="cashierMaxDiscountPct"
                  name="cashierMaxDiscountPct"
                  required
                  type="text"
                  value={cashierMaxDiscountPct}
                  onChange={(e) => setCashierMaxDiscountPct(e.target.value)}
                  placeholder="5.00"
                  className="h-10 pr-8 font-mono focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={isSaving}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-mono">
                  %
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Cashiers cannot grant discounts exceeding this rate. Store owners have no discount cap.
              </p>
              {fieldErrors.cashierMaxDiscountPct && (
                <p className="text-xs text-destructive">{fieldErrors.cashierMaxDiscountPct}</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-xs">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Users className="h-5 w-5 text-primary" />
              Garage & Wholesale Prices
            </CardTitle>
            <CardDescription className="text-xs">
              Default discount off the retail price for garage and wholesale customers. A product&apos;s own
              garage or wholesale price, if set, is used instead.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 max-w-xl">
            {(
              [
                ['garageDiscountPct', 'Garage discount (%)', garageDiscountPct, setGarageDiscountPct],
                ['wholesaleDiscountPct', 'Wholesale discount (%)', wholesaleDiscountPct, setWholesaleDiscountPct],
              ] as const
            ).map(([id, label, value, setter]) => (
              <div key={id} className="space-y-1.5">
                <label htmlFor={id} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {label}
                </label>
                <div className="relative">
                  <Input
                    id={id}
                    required
                    value={value}
                    onChange={(e) => setter(e.target.value)}
                    className="h-10 pr-8 font-mono"
                    disabled={isSaving}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-mono">%</span>
                </div>
                {fieldErrors[id] && <p className="text-xs text-destructive">{fieldErrors[id]}</p>}
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Invoice Template */}
        <Card className="shadow-xs">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Invoice Template
            </CardTitle>
            <CardDescription className="text-xs">
              The paper the invoice prints on and what it shows. Applies to new prints and reprints.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-1.5 max-w-sm">
              <label
                htmlFor="paperSize"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Paper Size
              </label>
              <Select
                value={invoiceTemplate.paperSize}
                onValueChange={(v) => setTemplate({ paperSize: v as PaperSizeId })}
                disabled={isSaving}
              >
                <SelectTrigger id="paperSize" className="w-full h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(PAPER_SIZES) as PaperSizeId[]).map((id) => (
                    <SelectItem key={id} value={id}>
                      {PAPER_SIZES[id].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {invoiceTemplate.paperSize === 'thermal80' && (
                <p className="text-[11px] text-muted-foreground">
                  Prints the compact receipt layout on an 80 mm receipt printer.
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['showLogo', 'Company logo', 'The logo from the Company Logo card.'],
                  ['showCustomer', 'Customer details', 'Customer name, phone and vehicle number.'],
                  ['showCashier', 'Cashier name', 'Who made the sale.'],
                  ['showPayment', 'Payment details', 'Payment method, cash given and balance.'],
                  ['showSignatures', 'Signature lines', 'Customer and authorized signature (not on thermal).'],
                ] as const
              ).map(([key, label, hint]) => (
                <div key={key} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div>
                    <Label htmlFor={key}>{label}</Label>
                    <p className="text-xs text-muted-foreground">{hint}</p>
                  </div>
                  <Switch
                    id={key}
                    checked={invoiceTemplate[key]}
                    onCheckedChange={(checked) => setTemplate({ [key]: checked })}
                    disabled={isSaving}
                  />
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="headerLines"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Extra Header Lines
              </label>
              <Textarea
                id="headerLines"
                rows={MAX_HEADER_LINES}
                value={invoiceTemplate.headerLines}
                onChange={(e) => setTemplate({ headerLines: e.target.value })}
                placeholder={'VAT Reg No: 123456789-7000\nEmail: sales@example.com'}
                className="focus-visible:ring-2 focus-visible:ring-ring text-xs"
                disabled={isSaving}
              />
              <p className="text-[11px] text-muted-foreground">
                Up to {MAX_HEADER_LINES} lines, printed under the shop address (e.g. tax or business registration number).
              </p>
              {fieldErrors.invoiceTemplate && (
                <p className="text-xs text-destructive">{fieldErrors.invoiceTemplate}</p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Thermal Receipt Configuration */}
        <Card className="shadow-xs">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <Receipt className="h-5 w-5 text-primary" />
              Receipt Layout & Policy Footer
            </CardTitle>
            <CardDescription className="text-xs">
              The short message printed at the bottom of invoices and receipts. Leave it empty to print no message.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="receiptFooter"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Receipt Footer Note
              </label>
              <Textarea
                id="receiptFooter"
                name="receiptFooter"
                rows={3}
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                placeholder="Thank you for your business!"
                className="focus-visible:ring-2 focus-visible:ring-ring text-xs"
                disabled={isSaving}
              />
              {fieldErrors.receiptFooter && (
                <p className="text-xs text-destructive">{fieldErrors.receiptFooter}</p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Save Button */}
        <div className="flex justify-end">
          <Button
            type="submit"
            disabled={isSaving}
            className="h-10 px-6 font-semibold gap-2 shadow-sm"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Saving Changes...</span>
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                <span>Save Settings</span>
              </>
            )}
          </Button>
        </div>
      </form>

      {/* Live preview beside the form on wide screens, below it otherwise */}
      <aside className="min-w-0 xl:sticky xl:top-0">
        <InvoicePreview
          shop={{
            shopName: shopName.trim() || 'Your Shop Name',
            address: address.trim() || null,
            phone: phone.trim() || null,
            receiptFooter: receiptFooter.trim() || null,
          }}
          template={invoiceTemplate}
          logoSrc={pickedLogo ?? undefined}
        />

        <PrintingCard
          shop={{
            shopName: shopName.trim() || 'Your Shop Name',
            address: address.trim() || null,
            phone: phone.trim() || null,
            receiptFooter: receiptFooter.trim() || null,
          }}
          template={invoiceTemplate}
        />
      </aside>
    </div>
  );
}

/** Upload or remove the company logo. Saves on its own, apart from the form's Save button. */
function LogoCard({
  preview,
  setPreview,
}: {
  preview: string | null;
  setPreview: (url: string | null) => void;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const run = async (action: () => Promise<{ success: boolean; error?: string; message?: string }>) => {
    setBusy(true);
    try {
      const res = await action();
      if (!res.success) {
        toast.error(res.error || 'Failed to update the logo');
        return;
      }
      toast.success(res.message);
      // Full reload so every logo on the page (sidebar, header) fetches the new image
      window.location.reload();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'An unexpected error occurred');
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = () => {
    const file = inputRef.current?.files?.[0];
    if (!file) {
      toast.error('Choose an image file first');
      return;
    }
    const formData = new FormData();
    formData.append('logo', file);
    void run(() => uploadLogo(formData));
  };

  return (
    <Card className="shadow-xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold flex items-center gap-2">
          <ImageIcon className="h-5 w-5 text-primary" />
          Company Logo
        </CardTitle>
        <CardDescription className="text-xs">
          Shown on the login page, the sidebar and header, printed invoices and PDF reports. PNG or JPEG, up to 1 MB. A square logo on a white or transparent background works best.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- local preview or dynamic logo */}
        <img
          src={preview ?? logoUrl()}
          alt="Company logo preview"
          className="h-24 w-24 shrink-0 rounded-lg border bg-white object-contain p-1"
        />
        <div className="flex-1 space-y-2">
          <label
            htmlFor="logo"
            className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Logo Image
          </label>
          <Input
            ref={inputRef}
            id="logo"
            type="file"
            accept="image/png,image/jpeg"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              setPreview(file ? URL.createObjectURL(file) : null);
            }}
            className="h-10 cursor-pointer"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={handleUpload} disabled={busy || !preview} className="gap-1.5">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              Upload Logo
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void run(removeLogo)}
              disabled={busy}
              className="gap-1.5"
            >
              <Trash2 className="h-4 w-4" />
              Use Default Logo
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
