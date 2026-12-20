'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Menu, UserCircle, LogOut, ShieldCheck, KeyRound } from 'lucide-react';
import { logoUrl } from '@/src/lib/logo';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ModeToggle } from '@/components/mode-toggle';
import { useSidebar } from '@/components/sidebar-context';
import { authClient, useSession } from '@/src/lib/auth-client';
import { toast } from 'sonner';
import { forgetOfflineCopy, serverReachable, useOptionalOfflineTill } from '@/components/offline/offline-till-provider';
import { listOutbox } from '@/src/lib/offline/store';

export function AppHeader({ shopName }: { shopName: string }) {
  const router = useRouter();
  const { setMobileOpen } = useSidebar();
  const { data: session } = useSession();

  const user = session?.user;
  const isOwner = user?.role === 'owner';

  const offline = useOptionalOfflineTill();

  const handleLogout = async () => {
    // Signing out removes this till's offline copy, and signing back in needs the internet: with
    // no internet that would stop offline billing on this PC until it comes back.
    if (!(await serverReachable())) {
      toast.error('No internet. Signing out now would stop offline billing on this till. Sign out when the internet is back.', {
        duration: 8000,
      });
      return;
    }
    // Send any bills still waiting first, so they don't sit on this PC until the next sign-in.
    try {
      await offline?.syncNow();
      const waiting = (await listOutbox()).length;
      if (
        waiting > 0 &&
        !confirm(
          `${waiting} offline bill${waiting === 1 ? ' has' : 's have'} not been sent yet. ${waiting === 1 ? 'It stays' : 'They stay'} on this PC and ${waiting === 1 ? 'is' : 'are'} sent after the next sign-in here. Sign out anyway?`,
        )
      ) {
        return;
      }
    } catch {
      // storage unavailable: nothing waiting that we could see
    }
    await forgetOfflineCopy();
    await authClient.signOut();
    router.push('/login');
    router.refresh();
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b bg-background/95 px-4 backdrop-blur-xs sm:px-6">
      <div className="flex items-center gap-3">
        {/* Mobile menu trigger */}
        <Button
          variant="outline"
          size="icon"
          className="md:hidden"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation menu"
        >
          <Menu className="h-5 w-5" />
        </Button>

        {/* Shop Name Placeholder */}
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- dynamic logo from /api/logo */}
          <img
            src={logoUrl()}
            alt=""
            width={32}
            height={32}
            className="h-8 w-8 shrink-0 rounded-md bg-white object-contain"
          />
          <div className="flex flex-col">
            <span className="font-semibold text-sm sm:text-base leading-tight">{shopName}</span>
            <span className="text-xs text-muted-foreground">Retail Point of Sale</span>
          </div>
        </div>
      </div>

      {/* Right controls */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Currency badge */}
        <Badge variant="secondary" className="hidden sm:inline-flex text-xs font-mono font-medium">
          LKR (Rs.)
        </Badge>

        {/* User Menu */}
        {user ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="gap-2 px-2.5 h-8 font-normal"
              >
                <div className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary">
                  {isOwner ? <ShieldCheck className="h-3.5 w-3.5" /> : <UserCircle className="h-3.5 w-3.5" />}
                </div>
                <span className="text-xs font-medium max-w-[120px] truncate hidden sm:inline">
                  {user.name || user.email}
                </span>
                <Badge
                  variant={isOwner ? 'default' : 'secondary'}
                  className="text-[10px] py-0 px-1.5 capitalize font-medium"
                >
                  {user.role || 'cashier'}
                </Badge>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="font-normal">
                <div className="flex flex-col space-y-1">
                  <p className="text-sm font-medium leading-none">{user.name}</p>
                  <p className="text-xs text-muted-foreground leading-none">{user.email}</p>
                  <div className="pt-1.5">
                    <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                      Role: {user.role || 'cashier'}
                    </span>
                  </div>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild className="cursor-pointer gap-2">
                <Link href="/change-password">
                  <KeyRound className="h-4 w-4" />
                  <span>Change password</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={handleLogout}
                className="text-destructive focus:bg-destructive/10 focus:text-destructive cursor-pointer gap-2"
              >
                <LogOut className="h-4 w-4" />
                <span>Log out</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <div className="hidden sm:flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
            <UserCircle className="h-3.5 w-3.5" />
            <span>Staff</span>
          </div>
        )}

        {/* Light / Dark Mode Toggle */}
        <ModeToggle />
      </div>
    </header>
  );
}
