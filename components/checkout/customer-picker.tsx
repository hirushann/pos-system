'use client';

import * as React from 'react';
import { Loader2, Plus, Search, UserCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createCustomer, searchCustomersForCheckout } from '@/src/actions/customers';
import { formatLKR } from '@/src/lib/money';
import { PRICE_LEVELS, PRICE_LEVEL_LABELS, type PriceLevel } from '@/src/lib/price-levels';
import Decimal from 'decimal.js';
import { isNetworkError, useOptionalOfflineTill } from '@/components/offline/offline-till-provider';
import { searchLocalCustomers } from '@/src/lib/offline/search';
import { looksLikePhone, phoneKey } from '@/src/lib/phone';

export interface PickedCustomer {
  id: number;
  name: string;
  phone: string | null;
  priceLevel: PriceLevel;
  creditLimit: string | null;
  /** Days a credit bill may stay unpaid (an older offline copy may not have it). */
  creditDays?: number;
  balance: string;
}

export function PriceLevelBadge({ level }: { level: PriceLevel }) {
  if (level === 'retail') return null;
  return (
    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
      {PRICE_LEVEL_LABELS[level]} prices
    </Badge>
  );
}

/** One-click Retail / Garage / Wholesale switch for a walk-in sale (owner only). */
export function PriceLevelSwitch({ value, onChange }: { value: PriceLevel; onChange: (l: PriceLevel) => void }) {
  return (
    <div role="radiogroup" aria-label="Price level" className="grid grid-cols-3 gap-1 rounded-lg border bg-muted/40 p-1">
      {PRICE_LEVELS.map((l) => (
        <button
          key={l}
          type="button"
          role="radio"
          aria-checked={value === l}
          onClick={() => onChange(l)}
          className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
            value === l ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          {PRICE_LEVEL_LABELS[l]}
        </button>
      ))}
    </div>
  );
}

/** Search registered customers (name or phone), pick one, or add a new one on the spot. */
export function CustomerPicker({
  value,
  onChange,
}: {
  value: PickedCustomer | null;
  onChange: (c: PickedCustomer | null) => void;
}) {
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<PickedCustomer[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const offline = useOptionalOfflineTill();
  const isOffline = offline ? !offline.online : false;
  const localCustomers = offline?.snapshot?.customers;

  React.useEffect(() => {
    if (!open) return;
    const q = query.trim();
    const local = () => setResults(localCustomers ? searchLocalCustomers(localCustomers, q) : []);
    const t = setTimeout(async () => {
      if (isOffline) return local();
      setLoading(true);
      try {
        setResults(await searchCustomersForCheckout(q));
      } catch (err) {
        if (isNetworkError(err)) local();
        else toast.error(err instanceof Error ? err.message : 'Could not search customers');
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [query, open, isOffline, localCustomers]);

  // The number typed is already a saved customer's: offer them, not a duplicate
  const typedKey = looksLikePhone(query) ? phoneKey(query) : '';
  const samePhone = typedKey.length >= 9 && results.some((c) => phoneKey(c.phone) === typedKey);

  const addNew = async () => {
    const name = query.trim();
    if (!name) return;
    if (isOffline) {
      return toast.error('New customers can only be added while online. Bill this one as a walk-in (type the name in Customer details).');
    }
    setAdding(true);
    const phone = /^[\d +-]{9,}$/.test(name) ? name : null;
    const res = await createCustomer({ name: phone ? 'Customer' : name, phone });
    setAdding(false);
    if (!res.success || !res.data) return toast.error(res.error || 'Could not add the customer');
    const created = await searchCustomersForCheckout(phone ?? name);
    const picked = created.find((c) => c.id === res.data!.id);
    if (picked) {
      onChange(picked);
      setOpen(false);
      setQuery('');
    }
  };

  if (value) {
    const owes = new Decimal(value.balance);
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border bg-background p-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <UserCheck className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="text-xs font-semibold truncate">{value.name}</span>
            <PriceLevelBadge level={value.priceLevel} />
          </div>
          <div className="text-[11px] text-muted-foreground">
            {value.phone && <span className="font-mono">{value.phone} · </span>}
            {owes.greaterThan(0) ? (
              <span className="text-amber-600 dark:text-amber-400">Owes {formatLKR(owes)}</span>
            ) : (
              <span>Nothing owed</span>
            )}
          </div>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove customer" onClick={() => onChange(null)}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
      <Input
        aria-label="Find a registered customer"
        placeholder="Registered customer: name or phone"
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        className="pl-8 h-8 text-xs bg-background"
      />
      {open && (
        <div className="absolute z-20 mt-1 w-full rounded-lg border bg-popover shadow-md text-xs max-h-64 overflow-y-auto">
          {loading && results.length === 0 ? (
            <div className="flex items-center gap-2 p-2.5 text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching...
            </div>
          ) : (
            results.map((c) => (
              <button
                key={c.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                  setQuery('');
                }}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-muted"
              >
                <span className="min-w-0">
                  <span className="font-medium">{c.name}</span>
                  {c.phone && <span className="ml-1.5 font-mono text-muted-foreground">{c.phone}</span>}
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <PriceLevelBadge level={c.priceLevel} />
                  {new Decimal(c.balance).greaterThan(0) && (
                    <span className="text-amber-600 dark:text-amber-400 font-mono">{formatLKR(c.balance)}</span>
                  )}
                </span>
              </button>
            ))
          )}
          {!loading && results.length === 0 && query.trim() === '' && (
            <div className="p-2.5 text-muted-foreground">No customers yet. Type a name to add one.</div>
          )}
          {isOffline && (
            <div className="border-t px-2.5 py-1.5 text-[11px] text-muted-foreground">
              Offline: customers from this till&apos;s copy. New customers need the internet.
            </div>
          )}
          {query.trim() !== '' && !isOffline && !samePhone && (
            <button
              type="button"
              disabled={adding}
              onMouseDown={(e) => e.preventDefault()}
              onClick={addNew}
              className="flex w-full items-center gap-1.5 border-t px-2.5 py-2 text-left text-primary hover:bg-muted"
            >
              {adding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Add &ldquo;{query.trim()}&rdquo; as a new customer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
