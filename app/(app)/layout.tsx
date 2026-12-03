import { requireUser } from '@/src/lib/auth-guards';
import { SidebarProvider } from '@/components/sidebar-context';
import { AppSidebar } from '@/components/app-sidebar';
import { AppHeader } from '@/components/app-header';
import { getShopProfile } from '@/src/data/shop';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Server-side authentication check for all routes under (app)/
  await requireUser();
  const { shopName } = await getShopProfile();

  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-muted/20">
        <AppSidebar shopName={shopName} />
        <div className="flex flex-1 flex-col overflow-hidden">
          <AppHeader shopName={shopName} />
          <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
            {children}
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}
