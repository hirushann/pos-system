import type { Metadata } from 'next';
import { requireUser } from '@/src/lib/auth-guards';
import { getCheckoutInitialData } from '@/src/data/checkout';
import { getOpeningStatus } from '@/src/lib/cash-up-ops';
import { CheckoutTerminal } from '@/components/checkout/checkout-terminal';
import { OpenDayPrompt } from '@/components/cash-up/opening-balance';

export const metadata: Metadata = {
  title: 'Checkout Register',
  description: 'Fast keyboard-driven point of sale billing and checkout.',
};

export default async function CheckoutPage() {
  const { user } = await requireUser();
  const [initialData, day] = await Promise.all([
    getCheckoutInitialData({ withCost: user.role === 'owner' }),
    getOpeningStatus(),
  ]);

  return (
    <div className="h-full">
      {!day.opening && !day.closed && <OpenDayPrompt date={day.date} suggestedFloat={day.suggestedFloat} />}
      <CheckoutTerminal
        initialProducts={initialData.initialProducts}
        vehicleMakes={initialData.vehicleMakes}
        isOwner={user.role === 'owner'}
        cashierMaxDiscountPct={initialData.settings.cashierMaxDiscountPct}
        levelDefaults={{
          garageDiscountPct: initialData.settings.garageDiscountPct,
          wholesaleDiscountPct: initialData.settings.wholesaleDiscountPct,
        }}
      />
    </div>
  );
}
