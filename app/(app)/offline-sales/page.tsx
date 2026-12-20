import type { Metadata } from 'next';
import { requireOwner } from '@/src/lib/auth-guards';
import { listOfflineFlags, listRejectedBills, listTills } from '@/src/lib/offline-ops';
import { OfflineFlagsView, RejectedBillsView, TillsList } from '@/components/offline/offline-flags-view';

export const metadata: Metadata = { title: 'Offline sales to check' };

export default async function OfflineSalesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  await requireOwner();
  const showAll = (await searchParams).show === 'all';
  const [flags, rejected, tills] = await Promise.all([
    listOfflineFlags({ includeResolved: showAll }),
    listRejectedBills({ includeResolved: showAll }),
    listTills(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Offline sales to check</h1>
        <p className="text-sm text-muted-foreground">
          Bills made while a till had no internet are recorded exactly as the customer was charged. These are the ones
          that need a look: stock that went below zero, credit over the limit, prices that changed, parts that were
          switched off, bills dated on a closed day, and bills the server could not record at all.
        </p>
      </div>
      <RejectedBillsView bills={rejected} />
      <OfflineFlagsView flags={flags} showAll={showAll} />
      <TillsList tills={tills} />
    </div>
  );
}
