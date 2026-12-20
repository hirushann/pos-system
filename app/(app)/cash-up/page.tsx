import type { Metadata } from 'next';
import { requireUser } from '@/src/lib/auth-guards';
import { getCashUpSummary, getRecentCashUps } from '@/src/lib/cash-up-ops';
import { CashUpView } from '@/components/cash-up/cash-up-view';

export const metadata: Metadata = {
  title: 'Cash-up',
  description: 'Count the drawer and close the day.',
};

export default async function CashUpPage() {
  const { user } = await requireUser();
  const isOwner = user.role === 'owner';

  const [summary, history] = await Promise.all([getCashUpSummary(undefined, { blind: !isOwner }), isOwner ? getRecentCashUps() : Promise.resolve([])]);

  return <CashUpView summary={summary} history={history} isOwner={isOwner} />;
}
