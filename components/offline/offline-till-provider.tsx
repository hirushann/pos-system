'use client';

/*
 * The offline till: knows whether the server can be reached, keeps this browser's local copy
 * (products, prices, customers) fresh, numbers and stores bills made with no internet, and
 * sends them to the server, oldest first, once it is back.
 */
import * as React from 'react';
import { toast } from 'sonner';
import { usePathname } from 'next/navigation';
import Decimal from 'decimal.js';
import {
  forgetSnapshot,
  getSnapshot,
  getTill,
  listOutbox,
  removeFromOutbox,
  saveOfflineSale,
  saveSnapshot,
  saveTill,
  updateOutboxEntry,
} from '@/src/lib/offline/store';
import type { OfflineSale, OfflineSnapshot, OutboxEntry, SnapshotTill, SyncResult } from '@/src/lib/offline/types';

const SNAPSHOT_EVERY_MS = 5 * 60_000;
const ONLINE_CHECK_MS = 30_000;
const OFFLINE_CHECK_MS = [2_000, 3_000, 5_000, 10_000];

export type TillUser = { id: string; name: string; role: 'owner' | 'cashier' };

/** Thrown in place of a network failure so screens show a clear message. */
export class OfflineError extends Error {
  constructor(message = 'No internet. This was not saved: only billing works offline.') {
    super(message);
    this.name = 'OfflineError';
  }
}

export function isNetworkError(err: unknown): boolean {
  return err instanceof OfflineError || err instanceof TypeError || (err instanceof Error && err.name === 'OfflineError');
}

interface OfflineTillValue {
  /** The browser storage has been read. */
  ready: boolean;
  online: boolean;
  user: TillUser;
  snapshot: OfflineSnapshot | null;
  till: SnapshotTill | null;
  outbox: OutboxEntry[];
  syncing: boolean;
  /** The server refused to sync because the login ended: sign in again to send the bills. */
  signedOut: boolean;
  reportNetworkFailure: () => void;
  refreshSnapshot: () => Promise<void>;
  syncNow: () => Promise<void>;
  /** Numbers the bill (e.g. T1-000042) and stores it in the outbox. */
  recordOfflineSale: (build: (receiptNumber: string, seq: number) => OfflineSale) => Promise<OfflineSale>;
  /** Credit this till has given a customer that the server doesn't know about yet. */
  unsyncedCredit: (customerId: number) => string;
}

const OfflineTillContext = React.createContext<OfflineTillValue | null>(null);

export function useOfflineTill(): OfflineTillValue {
  const ctx = React.useContext(OfflineTillContext);
  if (!ctx) throw new Error('useOfflineTill must be used inside OfflineTillProvider');
  return ctx;
}

/** Same as useOfflineTill, but null outside the app shell (e.g. the invoice pages). */
export function useOptionalOfflineTill(): OfflineTillValue | null {
  return React.useContext(OfflineTillContext);
}

export async function serverReachable(): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5_000);
  try {
    const res = await fetch('/api/offline/ping', { cache: 'no-store', signal: ctrl.signal });
    // 503 is the maintenance page: treat it like no internet so billing carries on
    return res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function OfflineTillProvider({ user, children }: { user: TillUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const [ready, setReady] = React.useState(false);
  const [online, setOnline] = React.useState(true);
  const [snapshot, setSnapshot] = React.useState<OfflineSnapshot | null>(null);
  const [till, setTill] = React.useState<SnapshotTill | null>(null);
  const [outbox, setOutbox] = React.useState<OutboxEntry[]>([]);
  const [syncing, setSyncing] = React.useState(false);
  const [signedOut, setSignedOut] = React.useState(false);

  const onlineRef = React.useRef(true);
  const tillRef = React.useRef<SnapshotTill | null>(null);
  const syncingRef = React.useRef(false);
  const checkTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineChecks = React.useRef(0);

  const reloadOutbox = React.useCallback(async () => {
    try {
      setOutbox(await listOutbox());
    } catch {
      // storage blocked (private window): nothing to show
    }
  }, []);

  const refreshSnapshot = React.useCallback(async () => {
    if (!onlineRef.current) return;
    const t = tillRef.current;
    try {
      const res = await fetch(`/api/offline/snapshot${t ? `?till=${t.id}` : ''}`, { cache: 'no-store' });
      if (res.status === 401) {
        setSignedOut(true);
        return;
      }
      if (!res.ok) return;
      const snap = (await res.json()) as OfflineSnapshot;
      await saveSnapshot(snap);
      setSnapshot(snap);
      setSignedOut(false);
      if (snap.till) {
        tillRef.current = snap.till;
        setTill(snap.till);
        await saveTill(snap.till);
      }
    } catch {
      // network trouble: the connectivity check will notice
    }
  }, []);

  const goOffline = React.useCallback(() => {
    if (!onlineRef.current) return;
    onlineRef.current = false;
    setOnline(false);
    offlineChecks.current = 0;
  }, []);

  const syncNow = React.useCallback(async () => {
    if (syncingRef.current || !onlineRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    let sent = 0;
    try {
      const entries = await listOutbox();
      for (const entry of entries) {
        let res: Response;
        try {
          res = await fetch('/api/offline/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(entry.sale),
            cache: 'no-store',
          });
        } catch {
          goOffline();
          break;
        }
        if (res.status === 401) {
          setSignedOut(true);
          break;
        }
        let body: SyncResult | null = null;
        try {
          body = (await res.json()) as SyncResult;
        } catch {
          body = null;
        }
        if (res.ok && body?.ok) {
          await removeFromOutbox(entry.sale.clientSaleId);
          sent++;
          continue;
        }
        if (body?.permanent && body.kept) {
          // The server can never record it, but kept it for the owner: drop it here so it can't
          // sit on this PC forever.
          await removeFromOutbox(entry.sale.clientSaleId);
          toast.error(`Bill ${entry.sale.receiptNumber} could not be recorded (${body.error}). It was sent to the owner to check.`, {
            duration: 10000,
          });
          continue;
        }
        await updateOutboxEntry({
          ...entry,
          attempts: entry.attempts + 1,
          lastError: body?.error ?? `The server answered ${res.status}. Will try again.`,
          lastTriedAt: new Date().toISOString(),
        });
        // A bill the server can't take (and couldn't keep) stays in the outbox with its error; the rest go on.
        // Server trouble (not that bill's fault): stop and try again later.
        if (!body?.permanent) break;
      }
    } catch {
      // storage trouble: try again on the next round
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await reloadOutbox();
      if (sent > 0) void refreshSnapshot();
    }
  }, [goOffline, reloadOutbox, refreshSnapshot]);

  // The check reschedules itself; a ref lets it call the latest version of itself
  const scheduleCheckRef = React.useRef<(delay: number) => void>(() => undefined);
  const scheduleCheck = React.useCallback(
    (delay: number) => {
      if (checkTimer.current) clearTimeout(checkTimer.current);
      checkTimer.current = setTimeout(async () => {
        const ok = await serverReachable();
        if (ok) {
          const wasOffline = !onlineRef.current;
          onlineRef.current = true;
          setOnline(true);
          offlineChecks.current = 0;
          if (wasOffline) {
            void refreshSnapshot();
            void syncNow();
          }
          scheduleCheckRef.current(ONLINE_CHECK_MS);
        } else {
          goOffline();
          const i = Math.min(offlineChecks.current++, OFFLINE_CHECK_MS.length - 1);
          scheduleCheckRef.current(OFFLINE_CHECK_MS[i]);
        }
      }, delay);
    },
    [goOffline, refreshSnapshot, syncNow],
  );
  React.useEffect(() => {
    scheduleCheckRef.current = scheduleCheck;
  }, [scheduleCheck]);

  const reportNetworkFailure = React.useCallback(() => {
    goOffline();
    scheduleCheck(OFFLINE_CHECK_MS[0]);
  }, [goOffline, scheduleCheck]);

  // Start: read storage, register the service worker, give a till page its till number
  const isTillPage = pathname === '/checkout' || pathname.startsWith('/checkout/');
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [snap, storedTill] = await Promise.all([getSnapshot(), getTill()]);
        if (cancelled) return;
        if (snap) setSnapshot(snap);
        if (storedTill) {
          tillRef.current = storedTill;
          setTill(storedTill);
        }
        await reloadOutbox();
      } catch {
        // storage unavailable
      }
      if (!cancelled) setReady(true);
      if (!navigator.onLine) goOffline();
      scheduleCheck(navigator.onLine ? 0 : OFFLINE_CHECK_MS[0]);
    })();
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then(() => navigator.serviceWorker.ready)
        .then((reg) => {
          // Keep what this page loaded before the worker took over (app code, the till page)
          const assets = performance
            .getEntriesByType('resource')
            .map((e) => e.name)
            .filter((u) => u.startsWith(location.origin + '/_next/static/'));
          reg.active?.postMessage({ type: 'warm', urls: assets, page: '/checkout' });
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
      if (checkTimer.current) clearTimeout(checkTimer.current);
    };
  }, [goOffline, reloadOutbox, scheduleCheck]);

  // A till page with no till yet: ask the server for one (T1, T2, ...)
  React.useEffect(() => {
    if (!ready || !online || till || !isTillPage) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/offline/till', { method: 'POST', cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { till: SnapshotTill };
        if (cancelled || tillRef.current) return;
        tillRef.current = body.till;
        setTill(body.till);
        await saveTill(body.till);
        void refreshSnapshot();
      } catch {
        // try again next visit
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, online, till, isTillPage, refreshSnapshot]);

  // Keep the copy fresh on a till: now and every 5 minutes while online.
  // Keyed on the till's id, not the object: every refresh stores a new till object, and
  // depending on that would fetch again at once, forever.
  const tillId = till?.id ?? null;
  React.useEffect(() => {
    if (!ready || !online || tillId === null) return;
    const first = setTimeout(() => void refreshSnapshot(), 0);
    const id = setInterval(() => void refreshSnapshot(), SNAPSHOT_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [ready, online, tillId, refreshSnapshot]);

  // Send waiting bills while online; retry every 30 s if some are still waiting
  React.useEffect(() => {
    if (!ready || !online || signedOut || outbox.length === 0) return;
    const first = setTimeout(() => void syncNow(), 0);
    const id = setInterval(() => void syncNow(), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [ready, online, signedOut, outbox.length, syncNow]);

  // Browser events, and failed requests from any screen (server actions included)
  React.useEffect(() => {
    const onOffline = () => reportNetworkFailure();
    const onOnline = () => scheduleCheck(0);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    const original = window.fetch;
    const patched: typeof window.fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      const isAction = headers.has('Next-Action');
      try {
        const res = await original(input, init);
        if (isAction && (res.status === 502 || res.status === 503 || res.status === 504)) {
          reportNetworkFailure();
          throw new OfflineError(
            res.status === 503
              ? 'The server is not available right now. This was not saved: only billing works until it is back.'
              : undefined,
          );
        }
        return res;
      } catch (err) {
        if (err instanceof TypeError && !(init?.signal?.aborted ?? false)) {
          reportNetworkFailure();
          if (isAction) throw new OfflineError();
        }
        throw err;
      }
    };
    window.fetch = patched;
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      if (window.fetch === patched) window.fetch = original;
    };
  }, [reportNetworkFailure, scheduleCheck]);

  const recordOfflineSale = React.useCallback(
    async (build: (receiptNumber: string, seq: number) => OfflineSale) => {
      const t = tillRef.current;
      if (!t) throw new Error('This browser has no till number yet. Open the till once while online.');
      const sale = await saveOfflineSale(t, build);
      await reloadOutbox();
      return sale;
    },
    [reloadOutbox],
  );

  const unsyncedCredit = React.useCallback(
    (customerId: number) =>
      outbox
        .filter((e) => e.sale.paymentMethod === 'credit' && e.sale.customerId === customerId)
        .reduce((sum, e) => sum.plus(e.sale.total), new Decimal(0))
        .toFixed(2),
    [outbox],
  );

  const value = React.useMemo<OfflineTillValue>(
    () => ({
      ready,
      online,
      user,
      snapshot,
      till,
      outbox,
      syncing,
      signedOut,
      reportNetworkFailure,
      refreshSnapshot,
      syncNow,
      recordOfflineSale,
      unsyncedCredit,
    }),
    [ready, online, user, snapshot, till, outbox, syncing, signedOut, reportNetworkFailure, refreshSnapshot, syncNow, recordOfflineSale, unsyncedCredit],
  );

  return <OfflineTillContext.Provider value={value}>{children}</OfflineTillContext.Provider>;
}

/** Signing out: forget the copy and the cached till page made for this person. Bills stay. */
export async function forgetOfflineCopy(): Promise<void> {
  try {
    await forgetSnapshot();
  } catch {
    // storage unavailable
  }
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'clear-pages' });
  } catch {
    // no service worker
  }
}
