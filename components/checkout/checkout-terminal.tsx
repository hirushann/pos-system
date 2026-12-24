'use client';

import * as React from 'react';
import { CheckoutSearchPanel } from './checkout-search-panel';
import { CheckoutCartPanel, type CartLineItem, type CustomerInfo } from './checkout-cart-panel';
import { DiscountDialog, type DiscountState } from './discount-dialog';
import { PaymentDialog } from './payment-dialog';
import { SaleSuccessDialog } from './sale-success-dialog';
import type { CheckoutPartItem, VehicleMakeOption } from '@/src/data/checkout';
import {
  completeSale,
  lookupBarcode,
  searchPartsAction,
  type BarcodeLookupResult,
  type CompleteSaleResultData,
  type ReceiptData,
} from '@/src/actions/sales';
import { playScanSuccessBeep, playScanErrorBeep } from '@/src/lib/audio-beeper';
import { LinkBarcodeDialog } from './link-barcode-dialog';
import Decimal from 'decimal.js';
import { toast } from 'sonner';
import { isPriceLevel, priceForLevel, type LevelDefaults, type PriceLevel } from '@/src/lib/price-levels';
import { CustomerPicker, PriceLevelSwitch, type PickedCustomer } from './customer-picker';
import { isNetworkError, useOfflineTill } from '@/components/offline/offline-till-provider';
import { OfflineBillPrint } from '@/components/offline/offline-bill-print';
import { lookupLocalBarcode, searchLocalParts, type LocalSearchParams } from '@/src/lib/offline/search';
import { computeOfflineSale } from '@/src/lib/offline/sale-math';
import { offlineReceiptData } from '@/src/lib/offline/receipt';
import { DEFAULT_INVOICE_TEMPLATE, type InvoiceTemplate } from '@/src/lib/invoice-template';
import { defaultDueDate } from '@/src/lib/credit-due';
import { getColomboDateString } from '@/src/lib/dates';

type Payment = {
  method: 'cash' | 'card' | 'cheque' | 'credit';
  amountTendered?: string;
  chequeNumber?: string;
  chequeBank?: string;
  chequeDate?: string;
  dueDate?: string;
};

type BarcodeLookup = {
  success: boolean;
  data?: BarcodeLookupResult;
  error?: string;
  productName?: string;
};

const CART_STORAGE_KEY = 'pos_checkout_cart_v1';

interface StoredCartData {
  items: CartLineItem[];
  customerInfo: CustomerInfo;
  discount: DiscountState;
  customer?: PickedCustomer | null;
  walkInLevel?: PriceLevel;
  /** Id sent with this cart's sale; kept so a retry after a lost answer can't sell twice. */
  saleKey?: string | null;
}

interface CheckoutTerminalProps {
  initialProducts: CheckoutPartItem[];
  vehicleMakes: VehicleMakeOption[];
  isOwner: boolean;
  cashierMaxDiscountPct: string;
  levelDefaults: LevelDefaults;
}

/** Re-prices a cart line for a price level (old saved carts only have unitPrice = retail). */
function repriceLine(line: CartLineItem, level: PriceLevel, defaults: LevelDefaults): CartLineItem {
  const retail = line.retailPrice ?? line.unitPrice;
  return {
    ...line,
    retailPrice: retail,
    unitPrice: priceForLevel(
      { price: retail, garagePrice: line.garagePrice ?? null, wholesalePrice: line.wholesalePrice ?? null },
      level,
      defaults,
    ),
  };
}

export function CheckoutTerminal({
  initialProducts,
  vehicleMakes,
  isOwner,
  cashierMaxDiscountPct,
  levelDefaults,
}: CheckoutTerminalProps) {
  const [cartItems, setCartItems] = React.useState<CartLineItem[]>([]);
  const [customerInfo, setCustomerInfo] = React.useState<CustomerInfo>({
    name: '',
    phone: '',
    vehicleNo: '',
  });
  const [discount, setDiscount] = React.useState<DiscountState>({
    type: 'none',
    value: '0',
  });
  const [customer, setCustomer] = React.useState<PickedCustomer | null>(null);
  // Owner-only level for a sale with no customer picked; a picked customer's own level always wins.
  const [walkInLevel, setWalkInLevel] = React.useState<PriceLevel>('retail');
  const ownLevel: PriceLevel = isOwner ? walkInLevel : 'retail';
  const priceLevel: PriceLevel = customer?.priceLevel ?? ownLevel;

  // Offline till: local copy, outbox and connectivity
  const offline = useOfflineTill();
  const isOffline = !offline.online;
  const { reportNetworkFailure } = offline;
  const snapshotRef = React.useRef(offline.snapshot);
  React.useEffect(() => {
    snapshotRef.current = offline.snapshot;
  }, [offline.snapshot]);
  const [offlinePrint, setOfflinePrint] = React.useState<{ data: ReceiptData; template: InvoiceTemplate; key: number } | null>(null);

  /** Server search online; the till's local copy (same matching and order) offline. */
  const searchParts = React.useCallback(
    async (params: LocalSearchParams): Promise<CheckoutPartItem[]> => {
      const local = () => {
        const snap = snapshotRef.current;
        return snap ? searchLocalParts(snap.products, snap.vehicleMakes, params) : [];
      };
      if (isOffline) return local();
      try {
        return await searchPartsAction(params);
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        reportNetworkFailure();
        return local();
      }
    },
    [isOffline, reportNetworkFailure],
  );

  /** Credit customers offline: what they owe as far as this till knows, unsynced bills included. */
  const customerForPayment = React.useMemo(
    () =>
      customer
        ? { ...customer, balance: new Decimal(customer.balance).plus(offline.unsyncedCredit(customer.id)).toFixed(2) }
        : null,
    [customer, offline],
  );

  // Dialog visibility states
  const [isDiscountOpen, setIsDiscountOpen] = React.useState(false);
  const [isPaymentOpen, setIsPaymentOpen] = React.useState(false);
  const [completedSale, setCompletedSale] = React.useState<(CompleteSaleResultData & { offline?: boolean }) | null>(null);
  const [isSuccessOpen, setIsSuccessOpen] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  // One id per cart, made on the first payment attempt and reused on every retry
  const [saleKey, setSaleKey] = React.useState<string | null>(null);
  const isSubmittingRef = React.useRef(false);
  React.useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);

  // Unlinked barcode state (for owner linking)
  const [unlinkedBarcode, setUnlinkedBarcode] = React.useState<string | null>(null);
  const [unlinkedQty, setUnlinkedQty] = React.useState<number>(1);
  const [isLinkDialogOpen, setIsLinkDialogOpen] = React.useState(false);

  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  // The saved cart is read back after mount; saving must wait for that, or the empty starting
  // cart would overwrite it (losing the cart, and its sale key, on every refresh).
  const [cartRestored, setCartRestored] = React.useState(false);

  // 1. Load cart from localStorage on mount (async to prevent cascading renders)
  React.useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const stored = localStorage.getItem(CART_STORAGE_KEY);
        if (stored) {
          const parsed: StoredCartData = JSON.parse(stored);
          if (Array.isArray(parsed.items)) {
            setCartItems(parsed.items);
          }
          if (parsed.customerInfo) {
            setCustomerInfo(parsed.customerInfo);
          }
          if (parsed.discount) {
            setDiscount(parsed.discount);
          }
          if (parsed.customer) {
            setCustomer(parsed.customer);
          }
          if (parsed.walkInLevel && isPriceLevel(parsed.walkInLevel)) {
            setWalkInLevel(parsed.walkInLevel);
          }
          if (parsed.saleKey) {
            setSaleKey(parsed.saleKey);
          }
        }
      } catch (e) {
        console.error('Failed to restore saved cart:', e);
      }
      setCartRestored(true);
    }, 0);

    return () => clearTimeout(timer);
  }, []);

  // 2. Persist cart to localStorage whenever it changes (once the saved one has been read back)
  React.useEffect(() => {
    if (!cartRestored) return;
    try {
      const stateToStore: StoredCartData = {
        items: cartItems,
        customerInfo,
        discount,
        customer,
        walkInLevel,
        saleKey,
      };
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(stateToStore));
    } catch (e) {
      console.error('Failed to save cart to localStorage:', e);
    }
  }, [cartRestored, cartItems, customerInfo, discount, customer, walkInLevel, saleKey]);

  // 3. Decimal calculations for financial totals
  const { subtotal, discountAmount, total } = React.useMemo(() => {
    let sub = new Decimal(0);
    for (const item of cartItems) {
      const line = new Decimal(item.unitPrice).times(item.quantity);
      sub = sub.plus(line);
    }

    let disc = new Decimal(0);
    const discVal = new Decimal(discount.value || '0');

    if (discount.type === 'percent' && !discVal.isZero()) {
      disc = sub.times(discVal).dividedBy(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } else if (discount.type === 'amount' && !discVal.isZero()) {
      disc = discVal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }

    // Ensure discount does not exceed subtotal
    if (disc.greaterThan(sub)) {
      disc = sub;
    }

    const net = sub.minus(disc);

    return {
      subtotal: sub,
      discountAmount: disc,
      total: net,
    };
  }, [cartItems, discount]);

  // 4. Cart actions
  const handleAddToCart = React.useCallback(
    (product: CheckoutPartItem, qtyToAdd: number = 1) => {
      setCartItems((prev) => {
        const existing = prev.find((i) => i.productId === product.id);
        if (existing) {
          // If already in cart, increment quantity up to available stock (offline: no cap, flagged later)
          const newQty = isOffline ? existing.quantity + qtyToAdd : Math.min(existing.quantity + qtyToAdd, product.stockQty);
          return prev.map((i) =>
            i.productId === product.id
              ? { ...i, quantity: newQty, stockQty: product.stockQty }
              : i,
          );
        }
        // Add new line
        return [
          ...prev,
          {
            productId: product.id,
            name: product.name,
            partNumber: product.partNumber,
            unitPrice: priceForLevel(product, priceLevel, levelDefaults),
            retailPrice: product.price,
            garagePrice: product.garagePrice,
            wholesalePrice: product.wholesalePrice,
            stockQty: product.stockQty,
            quantity: isOffline ? qtyToAdd : Math.min(qtyToAdd, product.stockQty),
            unit: product.unit,
            binLocation: product.binLocation,
          },
        ];
      });
    },
    [priceLevel, levelDefaults, isOffline],
  );

  /** Picking a garage / wholesale customer re-prices the whole cart. */
  const handleSelectCustomer = React.useCallback(
    (c: PickedCustomer | null) => {
      setCustomer(c);
      const level = c?.priceLevel ?? ownLevel;
      setCartItems((prev) => prev.map((l) => repriceLine(l, level, levelDefaults)));
      if (c) {
        setCustomerInfo((info) => ({
          ...info,
          name: info.name.trim() ? info.name : c.name,
          phone: info.phone.trim() ? info.phone : (c.phone ?? ''),
        }));
      }
    },
    [levelDefaults, ownLevel],
  );

  const handleSetWalkInLevel = React.useCallback(
    (level: PriceLevel) => {
      setWalkInLevel(level);
      setCartItems((prev) => prev.map((l) => repriceLine(l, level, levelDefaults)));
    },
    [levelDefaults],
  );

  const handleUpdateQuantity = React.useCallback((productId: number, newQty: number) => {
    setCartItems((prev) =>
      prev.map((i) => (i.productId === productId ? { ...i, quantity: newQty } : i)),
    );
  }, []);

  const handleRemoveItem = React.useCallback((productId: number) => {
    setCartItems((prev) => prev.filter((i) => i.productId !== productId));
  }, []);

  const handleClearCart = React.useCallback(() => {
    setCartItems([]);
    setDiscount({ type: 'none', value: '0' });
    setCustomerInfo({ name: '', phone: '', vehicleNo: '' });
    setCustomer(null);
    setWalkInLevel('retail');
    setSaleKey(null);
    localStorage.removeItem(CART_STORAGE_KEY);
    toast.info('Cart cleared');
  }, []);

  // 5. Unified Barcode Scan Processor
  const handleProcessBarcodeScan = React.useCallback(
    async (rawCode: string): Promise<boolean> => {
      let qty = 1;
      let code = rawCode.trim();

      // Check quantity prefix: e.g. 4*2000000004
      const prefixMatch = code.match(/^(\d+)\*(.+)$/);
      if (prefixMatch) {
        qty = Math.max(1, parseInt(prefixMatch[1], 10));
        code = prefixMatch[2].trim();
      }

      if (!code) return false;

      const localLookup = (): BarcodeLookup => {
        const snap = snapshotRef.current;
        const hit = snap ? lookupLocalBarcode(snap.products, code) : null;
        if (!hit) return { success: false, error: 'not_found' };
        return { success: true, data: { barcodeId: 0, code, kind: 'local', product: { ...hit, isActive: true } } };
      };
      let res: BarcodeLookup;
      let usedLocal = isOffline;
      if (isOffline) {
        res = localLookup();
      } else {
        try {
          res = await lookupBarcode(code);
        } catch (err) {
          if (!isNetworkError(err)) throw err;
          reportNetworkFailure();
          usedLocal = true;
          res = localLookup();
        }
      }

      if (res.success && res.data) {
        const p = res.data.product;
        // Check stock against current cart (offline the till may sell past its copy)
        const existing = cartItems.find((i) => i.productId === p.id);
        const inCart = existing ? existing.quantity : 0;
        if (!usedLocal && inCart + qty > p.stockQty) {
          playScanErrorBeep();
          toast.error(
            `Insufficient stock for "${p.partNumber}". Available: ${p.stockQty}, already ${inCart} in cart.`,
          );
          return true; // recognized product
        }

        const checkoutItem: CheckoutPartItem = {
          id: p.id,
          sku: p.sku,
          name: p.name,
          partNumber: p.partNumber,
          brandName: p.brandName,
          binLocation: p.binLocation,
          unit: p.unit,
          price: p.price,
          garagePrice: p.garagePrice,
          wholesalePrice: p.wholesalePrice,
          stockQty: p.stockQty,
          alternateNumbers: [],
          isGenuine: p.isGenuine,
        };

        handleAddToCart(checkoutItem, qty);
        playScanSuccessBeep();
        toast.success(
          `Added ${qty > 1 ? `${qty}x ` : ''}${p.partNumber} to cart`,
          { duration: 2000 },
        );
        return true;
      }

      // Handle scan errors
      playScanErrorBeep();

      if (res.error === 'inactive') {
        toast.error(
          `Part "${res.productName || code}" is inactive and cannot be sold`,
        );
        return true;
      }

      if (res.error === 'out_of_stock') {
        toast.error(`Part "${res.productName || code}" is out of stock`);
        return true;
      }

      // res.error === 'not_found'
      if (usedLocal) {
        // Typed words (not a scan) fall through to the search list without a warning
        if (!/\s/.test(code)) toast.error(`Barcode ${code} is not in this till's copy. Search the part by number instead.`);
        return false;
      }
      if (isOwner) {
        toast.error(`Barcode ${code} not found`, {
          description: 'Link this barcode to a catalog part.',
          action: {
            label: 'Link to a product',
            onClick: () => {
              setUnlinkedBarcode(code);
              setUnlinkedQty(qty);
              setIsLinkDialogOpen(true);
            },
          },
          duration: 9000,
        });
      } else {
        toast.error(`Barcode ${code} not found`);
      }

      return false;
    },
    [cartItems, handleAddToCart, isOwner, isOffline, reportNetworkFailure],
  );

  // 6. Global Keyboard Shortcuts & USB Scanner Burst Detector
  const burstBufferRef = React.useRef<string>('');
  const lastKeyTimeRef = React.useRef<number>(0);
  const prefixRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      // Handle function shortcuts regardless of focus
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (cartItems.length > 0) {
          setIsDiscountOpen(true);
        } else {
          toast.info('Add parts to cart before applying discount');
        }
        return;
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (cartItems.length > 0) {
          setIsPaymentOpen(true);
        } else {
          toast.info('Cart is empty. Add parts to proceed to payment');
        }
        return;
      } else if (e.key === 'Escape') {
        // Never close the payment dialog mid-save: the cashier would think it was cancelled
        if (isSubmittingRef.current) return;
        setIsDiscountOpen(false);
        setIsPaymentOpen(false);
        setIsSuccessOpen(false);
        setIsLinkDialogOpen(false);
        return;
      }

      // NEVER take keystrokes from a field the cashier is typing in!
      if (isInput) {
        return;
      }

      // Check human-typed quantity prefix outside inputs: e.g. "4*"
      if (e.key === '*' && /^\d+$/.test(burstBufferRef.current)) {
        prefixRef.current = parseInt(burstBufferRef.current, 10);
        burstBufferRef.current = '';
        return;
      }

      const now = performance.now();
      const delta = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      if (e.key === 'Enter') {
        const buffer = burstBufferRef.current;
        burstBufferRef.current = '';

        // Scanner burst: keys under 50ms apart, at least 6 characters
        if (buffer.length >= 6) {
          e.preventDefault();
          let finalCode = buffer;
          if (prefixRef.current && !finalCode.includes('*')) {
            finalCode = `${prefixRef.current}*${buffer}`;
            prefixRef.current = null;
          }
          handleProcessBarcodeScan(finalCode);
        }
        return;
      }

      if (e.key.length === 1) {
        // Keys under 50ms apart are from scanner burst
        if (delta < 50) {
          burstBufferRef.current += e.key;
        } else {
          burstBufferRef.current = e.key;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [cartItems.length, handleProcessBarcodeScan]);

  // 6. Complete Sale Execution
  const clearCartAfterSale = () => {
    setCartItems([]);
    setDiscount({ type: 'none', value: '0' });
    setCustomerInfo({ name: '', phone: '', vehicleNo: '' });
    setCustomer(null);
    setWalkInLevel('retail');
    setSaleKey(null);
    localStorage.removeItem(CART_STORAGE_KEY);
  };

  /** No internet: bill from the till's copy, keep it in the outbox, print it from local data. */
  const completeOffline = async (payment: Payment, key: string): Promise<void> => {
    const till = offline.till;
    if (!till) {
      toast.error('This browser has no till number yet, so it cannot bill offline. Open the till once while online.', {
        duration: 6000,
      });
      return;
    }
    const math = computeOfflineSale({
      lines: cartItems.map((l) => ({
        product: {
          id: l.productId,
          name: l.name,
          partNumber: l.partNumber,
          unit: l.unit,
          price: l.retailPrice ?? l.unitPrice,
          garagePrice: l.garagePrice ?? null,
          wholesalePrice: l.wholesalePrice ?? null,
        },
        quantity: l.quantity,
      })),
      priceLevel,
      levelDefaults,
      discountType: discount.type,
      discountValue: discount.value,
      role: offline.user.role,
      cashierMaxDiscountPct,
      payment,
      customer: customerForPayment,
    });
    if (!math.ok) {
      toast.error(math.error, { duration: 5000 });
      return;
    }
    const sale = await offline.recordOfflineSale((receiptNumber, offlineSeq) => ({
      clientSaleId: key,
      tillId: till.id,
      offlineSeq,
      receiptNumber,
      createdAt: new Date().toISOString(),
      cashierId: offline.user.id,
      cashierName: offline.user.name,
      priceLevel,
      customerId: customer?.id ?? null,
      customerName: customerInfo.name.trim() || customer?.name || null,
      customerPhone: customerInfo.phone.trim() || customer?.phone || null,
      vehicleNo: customerInfo.vehicleNo.trim() || null,
      paymentMethod: payment.method,
      amountTendered: math.amountTendered,
      changeGiven: math.changeGiven,
      chequeNumber: payment.method === 'cheque' ? payment.chequeNumber?.trim() || null : null,
      chequeBank: payment.method === 'cheque' ? payment.chequeBank?.trim() || null : null,
      chequeDate: payment.method === 'cheque' ? payment.chequeDate || null : null,
      discountType: discount.type,
      discountValue: discount.value || '0',
      subtotal: math.subtotal,
      discount: math.discount,
      total: math.total,
      customerBalanceAfter: math.customerBalanceAfter,
      dueDate:
        payment.method === 'credit'
          ? payment.dueDate || defaultDueDate(getColomboDateString(new Date()), customer?.creditDays)
          : null,
      items: math.items,
    }));

    clearCartAfterSale();
    setIsPaymentOpen(false);
    setCompletedSale({
      saleId: 0,
      receiptNumber: sale.receiptNumber,
      total: sale.total,
      subtotal: sale.subtotal,
      discount: sale.discount,
      changeGiven: sale.changeGiven,
      amountTendered: sale.amountTendered,
      paymentMethod: sale.paymentMethod,
      chequeNumber: sale.chequeNumber,
      priceLevel: sale.priceLevel,
      customerName: sale.customerName,
      customerBalance: sale.customerBalanceAfter,
      dueDate: sale.dueDate ?? null,
      offline: true,
    });
    setIsSuccessOpen(true);
    const snap = snapshotRef.current;
    setOfflinePrint({
      data: offlineReceiptData(sale, snap?.shop ?? null),
      template: snap?.template ?? DEFAULT_INVOICE_TEMPLATE,
      key: Date.now(),
    });
  };

  const handleConfirmSale = async (payment: Payment) => {
    if (cartItems.length === 0) {
      toast.error('Cart cannot be empty');
      return;
    }

    const key = saleKey ?? crypto.randomUUID();
    if (!saleKey) {
      setSaleKey(key);
      // Save it before sending, so it survives a reload while the request is in flight
      try {
        const stored = JSON.parse(localStorage.getItem(CART_STORAGE_KEY) || '{}');
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify({ ...stored, saleKey: key }));
      } catch {
        // storage unavailable: the in-memory key still protects retries on this page
      }
    }

    setIsSubmitting(true);
    if (isOffline) {
      try {
        await completeOffline(payment, key);
      } catch (err) {
        toast.error(err instanceof Error ? `Could not save the bill on this till: ${err.message}` : 'Could not save the bill on this till');
      } finally {
        setIsSubmitting(false);
      }
      return;
    }
    try {
      const res = await completeSale({
        clientSaleId: key,
        items: cartItems.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
        })),
        paymentMethod: payment.method,
        customerId: customer?.id ?? null,
        priceLevel: customer ? null : ownLevel,
        amountTendered: payment.amountTendered,
        chequeNumber: payment.chequeNumber,
        chequeBank: payment.chequeBank,
        chequeDate: payment.chequeDate,
        dueDate: payment.method === 'credit' ? payment.dueDate : undefined,
        discountType: discount.type,
        discountValue: discount.value,
        customerName: customerInfo.name.trim() || undefined,
        customerPhone: customerInfo.phone.trim() || undefined,
        vehicleNo: customerInfo.vehicleNo.trim() || undefined,
      });

      if (!res.success || !res.data) {
        toast.error(res.error || 'Failed to complete sale', { duration: 4000 });
        setIsSubmitting(false);
        return;
      }

      if (res.data.alreadyRecorded) {
        toast.info(`This sale was already saved as ${res.data.receiptNumber}. It was not charged again.`, {
          duration: 6000,
        });
      }

      // Success: Clear cart & storage
      clearCartAfterSale();
      void offline.refreshSnapshot();

      // Close payment dialog and open success dialog
      setIsPaymentOpen(false);
      setCompletedSale(res.data);
      setIsSuccessOpen(true);
    } catch (err: unknown) {
      if (isNetworkError(err)) {
        // The internet dropped mid-sale: bill it offline with the same id, so if the server did
        // get it, sync finds it and nothing is recorded twice.
        reportNetworkFailure();
        try {
          await completeOffline(payment, key);
        } catch (e) {
          toast.error(e instanceof Error ? `Could not save the bill on this till: ${e.message}` : 'Could not save the bill on this till');
        }
      } else {
        const msg = err instanceof Error ? err.message : 'Checkout encountered an error';
        toast.error(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNewSale = () => {
    setIsSuccessOpen(false);
    setCompletedSale(null);
    setOfflinePrint(null);
    setTimeout(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }, 50);
  };

  return (
    <div className="flex flex-col h-[calc(100vh-5rem)] min-h-[600px] gap-3">
      {/* Keyboard Shortcut Hints Bar */}
      <div className="flex items-center justify-between rounded-lg border bg-card/80 px-3 py-1.5 text-xs text-muted-foreground shadow-2xs shrink-0 flex-wrap gap-2">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-semibold text-foreground flex items-center gap-1.5">
            <span className={`flex h-2 w-2 rounded-full ${isOffline ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
            <span>POS Register{isOffline ? ' (offline)' : ''}</span>
          </span>
          <div className="flex items-center gap-1.5">
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              F2
            </kbd>
            <span>Search</span>
          </div>
          <div className="flex items-center gap-1.5">
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              ↑ / ↓
            </kbd>
            <span>Select</span>
          </div>
          <div className="flex items-center gap-1.5">
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              Enter
            </kbd>
            <span>Add to Cart</span>
          </div>
          <div className="flex items-center gap-1.5">
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              F4
            </kbd>
            <span>Discount</span>
          </div>
          <div className="flex items-center gap-1.5">
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              F9
            </kbd>
            <span>Pay & Complete</span>
          </div>
          <div className="flex items-center gap-1.5">
            <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
              Esc
            </kbd>
            <span>Close</span>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-[11px]">
          <span>Role:</span>
          <span className="font-semibold uppercase text-foreground">{isOwner ? 'Owner' : 'Cashier'}</span>
          {!isOwner && <span>(Max discount: {cashierMaxDiscountPct}%)</span>}
        </div>
      </div>

      {/* Main Split Grid (Search Left, Cart Right) */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-12 gap-3 min-h-0 overflow-hidden">
        {/* Left Column: Search & Results (7 columns on large desktop, 6 on medium) */}
        <div className="h-full min-h-[350px] lg:col-span-7 xl:col-span-7 overflow-hidden">
          <CheckoutSearchPanel
            initialProducts={initialProducts}
            vehicleMakes={vehicleMakes}
            onAddToCart={handleAddToCart}
            priceLevel={priceLevel}
            levelDefaults={levelDefaults}
            onProcessBarcodeScan={handleProcessBarcodeScan}
            searchInputRef={searchInputRef}
            searchParts={searchParts}
            allowOutOfStock={isOffline}
          />
        </div>

        {/* Right Column: Cart, Customer, Totals & Pay (5 columns) */}
        <div className="h-full min-h-[350px] lg:col-span-5 xl:col-span-5 overflow-hidden">
          <CheckoutCartPanel
            items={cartItems}
            customerInfo={customerInfo}
            onUpdateCustomerInfo={setCustomerInfo}
            onUpdateQuantity={handleUpdateQuantity}
            onRemoveItem={handleRemoveItem}
            onClearCart={handleClearCart}
            subtotal={subtotal}
            discount={discount}
            discountAmount={discountAmount}
            total={total}
            onOpenDiscount={() => setIsDiscountOpen(true)}
            onOpenPayment={() => setIsPaymentOpen(true)}
            priceLevel={priceLevel}
            customerSlot={
              <CustomerPicker value={customer} onChange={handleSelectCustomer} />
            }
            levelSlot={
              isOwner && !customer ? (
                <PriceLevelSwitch value={walkInLevel} onChange={handleSetWalkInLevel} />
              ) : null
            }
            hasCustomer={customer !== null}
            allowOversell={isOffline}
          />
        </div>
      </div>

      {/* F4 Discount Modal */}
      <DiscountDialog
        open={isDiscountOpen}
        onOpenChange={setIsDiscountOpen}
        subtotal={subtotal}
        currentDiscount={discount}
        onApplyDiscount={setDiscount}
        isOwner={isOwner}
        cashierMaxDiscountPct={cashierMaxDiscountPct}
      />

      {/* F9 Payment Modal */}
      <PaymentDialog
        open={isPaymentOpen}
        onOpenChange={setIsPaymentOpen}
        total={total}
        subtotal={subtotal}
        discountAmount={discountAmount}
        itemCount={cartItems.reduce((acc, curr) => acc + curr.quantity, 0)}
        onConfirmSale={handleConfirmSale}
        isSubmitting={isSubmitting}
        customer={customerForPayment}
      />

      {/* Sale Success Modal */}
      <SaleSuccessDialog
        open={isSuccessOpen}
        onOpenChange={setIsSuccessOpen}
        saleData={completedSale}
        onNewSale={handleNewSale}
        onPrint={
          completedSale?.offline && offlinePrint
            ? () => setOfflinePrint((p) => (p ? { ...p, key: Date.now() } : p))
            : undefined
        }
      />

      {/* Bills made offline print from the till's own data (80 mm layout) */}
      {offlinePrint && <OfflineBillPrint data={offlinePrint.data} template={offlinePrint.template} printKey={offlinePrint.key} />}

      {/* Owner Link Barcode Modal */}
      <LinkBarcodeDialog
        open={isLinkDialogOpen}
        onOpenChange={setIsLinkDialogOpen}
        barcode={unlinkedBarcode || ''}
        qty={unlinkedQty}
        onLinkedAndAdded={(product, q) => handleAddToCart(product, q)}
      />
    </div>
  );
}
