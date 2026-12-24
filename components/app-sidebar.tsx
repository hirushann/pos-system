'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ShoppingCart,
  Package,
  Boxes,
  Receipt,
  BarChart3,
  Users,
  Settings,
  ChevronLeft,
  ChevronRight,
  Printer,
  Truck,
  LayoutDashboard,
  Wallet,
  Contact,
  CloudOff,
  ClipboardCheck,
  History,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSidebar } from '@/components/sidebar-context';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

import { useSession } from '@/src/lib/auth-client';
import { BRAND } from '@/src/lib/brand';
import { logoUrl } from '@/src/lib/logo';

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  ownerOnly?: boolean;
  /** Only the developer's super admin login. */
  superAdminOnly?: boolean;
  /** Shows the count of offline sales the owner still has to check. */
  badge?: 'offlineFlags';
}

const navItems: NavItem[] = [
  { title: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, ownerOnly: true },
  { title: 'Checkout', href: '/checkout', icon: ShoppingCart },
  { title: 'Products', href: '/products', icon: Package },
  { title: 'Labels', href: '/labels', icon: Printer, ownerOnly: true },
  { title: 'Inventory', href: '/inventory', icon: Boxes },
  { title: 'Stock-take', href: '/inventory/stock-take', icon: ClipboardCheck },
  { title: 'Sales', href: '/sales', icon: Receipt },
  { title: 'Cash-up', href: '/cash-up', icon: Wallet },
  { title: 'Customers', href: '/customers', icon: Contact },
  { title: 'Offline sales to check', href: '/offline-sales', icon: CloudOff, ownerOnly: true, badge: 'offlineFlags' },
  { title: 'Suppliers', href: '/suppliers', icon: Truck, ownerOnly: true },
  { title: 'Reports', href: '/reports', icon: BarChart3, ownerOnly: true },
  { title: 'Users', href: '/users', icon: Users, ownerOnly: true },
  { title: 'Settings', href: '/settings', icon: Settings, ownerOnly: true },
  { title: 'Activity log', href: '/activity', icon: History, ownerOnly: true, superAdminOnly: true },
];

export function AppSidebar({
  shopName,
  isOwner: ownerFromServer,
  isSuperAdmin = false,
  offlineFlagCount = 0,
}: {
  shopName: string;
  isSuperAdmin?: boolean;
  /** From the server, so the menu stays right when the session can't be checked (offline). */
  isOwner?: boolean;
  offlineFlagCount?: number;
}) {
  const pathname = usePathname();
  const { isCollapsed, toggleCollapse, isMobileOpen, setMobileOpen } = useSidebar();
  const { data: session } = useSession();
  const isOwner = ownerFromServer ?? session?.user?.role === 'owner';

  const visibleItems = navItems.filter((item) => (!item.ownerOnly || isOwner) && (!item.superAdminOnly || isSuperAdmin));

  const renderNavLinks = (collapsed: boolean, onItemClick?: () => void) => {
    return (
      <nav className="flex flex-col gap-1 px-2 py-4">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          // The longest matching link wins, so /inventory/stock-take lights up Stock-take, not Inventory
          const matches = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
          const isActive =
            matches(item.href) && !visibleItems.some((o) => o.href.length > item.href.length && matches(o.href));

          const linkContent = (
            <Link
              key={item.href}
              href={item.href}
              onClick={onItemClick}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                collapsed && 'justify-center px-2',
              )}
            >
              <span className="relative">
                <Icon className="h-5 w-5 shrink-0" />
                {collapsed && item.badge === 'offlineFlags' && offlineFlagCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-card" />
                )}
              </span>
              {!collapsed && <span className="flex-1">{item.title}</span>}
              {!collapsed && item.badge === 'offlineFlags' && offlineFlagCount > 0 && (
                <span
                  className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                  aria-label={`${offlineFlagCount} to check`}
                >
                  {offlineFlagCount}
                </span>
              )}
            </Link>
          );

          if (collapsed) {
            return (
              <Tooltip key={item.href}>
                <TooltipTrigger asChild>{linkContent}</TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {item.title}
                </TooltipContent>
              </Tooltip>
            );
          }

          return linkContent;
        })}
      </nav>
    );
  };

  return (
    <>
      {/* Mobile Drawer */}
      <Sheet open={isMobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetHeader className="border-b px-6 py-4 text-left">
            <SheetTitle className="flex items-center gap-2 text-base font-semibold">
              {/* eslint-disable-next-line @next/next/no-img-element -- dynamic logo from /api/logo */}
              <img
                src={logoUrl()}
                alt=""
                width={32}
                height={32}
                className="h-8 w-8 shrink-0 rounded-lg bg-white object-contain"
              />
              <div className="flex flex-col">
                <span className="leading-tight">{shopName}</span>
                <span className="text-xs font-normal text-muted-foreground">{BRAND.subtitle}</span>
              </div>
            </SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto">
            {renderNavLinks(false, () => setMobileOpen(false))}
          </div>
        </SheetContent>
      </Sheet>

      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden md:flex md:flex-col border-r bg-card transition-all duration-300 ease-in-out shrink-0 select-none',
          isCollapsed ? 'w-16' : 'w-64',
        )}
      >
        {/* Brand Header */}
        <div
          className={cn(
            'flex h-16 items-center border-b px-4',
            isCollapsed ? 'justify-center' : 'justify-between',
          )}
        >
          <div className="flex items-center gap-2.5 overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element -- dynamic logo from /api/logo */}
            <img
              src={logoUrl()}
              alt={shopName}
              width={36}
              height={36}
              className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain shadow-xs"
            />
            {!isCollapsed && (
              <div className="flex flex-col overflow-hidden">
                <span className="text-sm font-semibold leading-tight tracking-tight">{shopName}</span>
                <span className="truncate text-xs text-muted-foreground">{BRAND.subtitle}</span>
              </div>
            )}
          </div>
        </div>

        {/* Navigation Area */}
        <div className="flex-1 overflow-y-auto py-2">
          {renderNavLinks(isCollapsed)}
        </div>

        {/* Bottom Collapse Toggle */}
        <div className="border-t p-2 flex flex-col gap-1">
          {/* Collapse Button */}
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleCollapse}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={cn(
              'w-full text-muted-foreground hover:text-foreground',
              isCollapsed ? 'px-0 justify-center' : 'justify-between px-3',
            )}
          >
            {!isCollapsed && <span className="text-xs font-normal">Collapse Sidebar</span>}
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </Button>
        </div>
      </aside>
    </>
  );
}
