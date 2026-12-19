'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertTriangle, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import { useOfflineTill } from './offline-till-provider';

function ago(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Offline · N bills waiting to sync", "Syncing…", and on other pages "only billing works offline". */
export function OfflineStatusBar() {
  const pathname = usePathname();
  const { ready, online, outbox, syncing, signedOut, snapshot, till, syncNow } = useOfflineTill();
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!ready) return null;
  const onTill = pathname === '/checkout';
  const waiting = outbox.length;
  const failed = outbox.filter((e) => e.lastError);
  const bills = plural(waiting, 'bill', 'bills');

  if (!online) {
    return (
      <div role="status" className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200 print:hidden">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1.5 font-semibold">
            <CloudOff className="h-4 w-4" />
            {onTill ? 'Offline' : 'No internet — only billing works offline'}
          </span>
          <span>· {bills} waiting to sync</span>
          {onTill && snapshot && <span className="text-xs opacity-80">· copy updated {ago(snapshot.takenAt, now)}</span>}
          {onTill && till && <span className="text-xs opacity-80">· till {till.code}</span>}
          {!onTill && (
            <Link href="/checkout" className="ml-auto font-semibold underline underline-offset-2">
              Open the till
            </Link>
          )}
        </div>
        {onTill && !snapshot && (
          <p className="mt-1 text-xs">
            This till has no local copy of the products yet, so it can only bill parts already on screen. Open the till
            once while online to take a copy.
          </p>
        )}
        {onTill && !till && (
          <p className="mt-1 text-xs font-semibold">
            This browser has no till number yet, so it cannot bill offline. Open the till once while online.
          </p>
        )}
      </div>
    );
  }

  if (waiting > 0 || signedOut) {
    return (
      <div role="status" className="mb-3 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-sm text-sky-900 dark:text-sky-200 print:hidden">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {signedOut ? (
            <span className="font-semibold">
              Sign in again to send {bills} made offline.{' '}
              <Link href="/login" className="underline underline-offset-2">
                Sign in
              </Link>
            </span>
          ) : syncing ? (
            <span className="flex items-center gap-1.5 font-semibold">
              <Loader2 className="h-4 w-4 animate-spin" /> Syncing… {bills} from offline
            </span>
          ) : (
            <span className="font-semibold">{bills} made offline waiting to sync</span>
          )}
          {!syncing && !signedOut && (
            <button type="button" onClick={() => void syncNow()} className="flex items-center gap-1 text-xs font-semibold underline underline-offset-2">
              <RefreshCw className="h-3.5 w-3.5" /> Send now
            </button>
          )}
        </div>
        {failed.length > 0 && (
          <details className="mt-1 text-xs">
            <summary className="flex cursor-pointer items-center gap-1 font-semibold text-red-700 dark:text-red-300">
              <AlertTriangle className="h-3.5 w-3.5" /> {plural(failed.length, 'bill', 'bills')} could not sync yet (kept on this computer)
            </summary>
            <ul className="mt-1 space-y-0.5 pl-5">
              {failed.map((e) => (
                <li key={e.sale.clientSaleId}>
                  <span className="font-mono font-semibold">{e.sale.receiptNumber}</span>: {e.lastError}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    );
  }

  if (onTill && snapshot) {
    return (
      <p className="mb-1 text-right text-[11px] text-muted-foreground print:hidden">
        Offline copy updated {ago(snapshot.takenAt, now)}
        {till ? ` · till ${till.code} (${till.name})` : ''}
      </p>
    );
  }
  return null;
}
