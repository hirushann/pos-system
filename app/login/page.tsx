import { Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { getShopProfile } from '@/src/data/shop';
import { logoUrl } from '@/src/lib/logo';
import { ModeToggle } from '@/components/mode-toggle';
import { LoginForm } from './login-form';

export default async function LoginPage() {
  const { shopName } = await getShopProfile();

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-muted/30 p-4 sm:p-6 md:p-10">
      {/* Top right theme toggle */}
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ModeToggle />
      </div>

      <div className="w-full max-w-md space-y-6">
        {/* Brand header */}
        <div className="flex flex-col items-center text-center space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- dynamic logo from /api/logo */}
          <img
            src={logoUrl('logo')}
            alt={shopName}
            fetchPriority="high"
            className="h-40 w-auto max-w-full rounded-2xl bg-white object-contain p-2 shadow-sm sm:h-48"
          />
          <h1 className="sr-only">{shopName}</h1>
          <p className="text-sm text-muted-foreground">
            Point of Sale & Inventory System
          </p>
        </div>

        {/* Login form card */}
        <div className="rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
          <Suspense fallback={<div className="h-48 flex items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}>
            <LoginForm />
          </Suspense>

          <div className="mt-6 border-t pt-4 text-center">
            <p className="text-xs text-muted-foreground">
              Cashier accounts are provisioned by the store owner.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
