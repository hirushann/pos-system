import { requireUser } from '@/src/lib/auth-guards';
import { SidebarProvider } from '@/components/sidebar-context';
import { AppSidebar } from '@/components/app-sidebar';
import { AppHeader } from '@/components/app-header';
import { getShopProfile } from '@/src/data/shop';
import { countOpenOfflineFlags } from '@/src/lib/offline-ops';
import { OfflineTillProvider } from '@/components/offline/offline-till-provider';
import { OfflineStatusBar } from '@/components/offline/offline-status-bar';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Server-side authentication check for all routes under (app)/
  const { user } = await requireUser();
  const { shopName } = await getShopProfile();
  const isOwner = user.role === 'owner';
  const offlineFlagCount = isOwner ? await countOpenOfflineFlags() : 0;

  return (
    <OfflineTillProvider user={{ id: user.id, name: user.name, role: isOwner ? 'owner' : 'cashier' }}>
      <SidebarProvider>
        <div className="flex min-h-screen w-full bg-muted/20">
          <AppSidebar shopName={shopName} isOwner={isOwner} isSuperAdmin={!!user.isSuperAdmin} offlineFlagCount={offlineFlagCount} />
          <div className="flex flex-1 flex-col overflow-hidden">
            <AppHeader shopName={shopName} />
            <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
              <OfflineStatusBar />
              {children}
            </main>
          </div>
        </div>
      </SidebarProvider>
    </OfflineTillProvider>
  );
}
