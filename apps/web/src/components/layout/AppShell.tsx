'use client';

import { ChevronsLeft, ChevronsRight, LogOut, MoreHorizontal, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth, useUser } from '@/auth/AuthProvider';
import { isActivePath, type NavItem, navFor, splitForBottomBar } from '@/auth/navigation';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { NotificationBell } from '@/features/notifications/NotificationBell';
import { NotificationStream } from '@/features/notifications/NotificationStream';
import { cn, initials } from '@/lib/utils';

const COLLAPSE_KEY = 'portal.sidebarCollapsed';

export function AppShell({ children }: { children: ReactNode }) {
  const user = useUser();
  const items = navFor(user.permissions);
  const [collapsed, setCollapsed] = useState(false);

  // Per-viewer convenience only: storage may be unavailable (private mode), so never required.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === '1');
    } catch {
      /* keep the default */
    }
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? '0' : '1');
      } catch {
        /* in memory only */
      }
      return !c;
    });
  };

  return (
    <NotificationStream>
      <div className="min-h-dvh bg-background">
        <a
          href="#main"
          className="sr-only z-50 rounded-sm bg-white px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>

        <aside
          className={cn(
            'fixed inset-y-0 left-0 z-30 hidden flex-col border-r bg-sidebar transition-[width] duration-200 md:flex',
            collapsed ? 'w-[72px]' : 'w-60',
          )}
          aria-label="Main navigation"
        >
          <div
            className={cn(
              'flex h-16 items-center gap-2 border-b',
              collapsed ? 'justify-center' : 'px-5',
            )}
          >
            <Logo />
            {!collapsed && <span className="font-semibold text-ink">Leave Portal</span>}
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto p-3">
            {items.map((item) => (
              <SideLink key={item.href} item={item} collapsed={collapsed} />
            ))}
          </nav>
          <Separator />
          <button
            type="button"
            onClick={toggle}
            className="m-3 flex h-11 items-center justify-center gap-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-ink"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <ChevronsRight className="size-4" />
            ) : (
              <>
                <ChevronsLeft className="size-4" /> Collapse
              </>
            )}
          </button>
        </aside>

        <div
          className={cn(
            'flex min-h-dvh flex-col transition-[padding] duration-200',
            collapsed ? 'md:pl-[72px]' : 'md:pl-60',
          )}
        >
          <TopBar />
          <main
            id="main"
            className="mx-auto w-full max-w-7xl flex-1 px-4 pt-5 pb-28 sm:px-6 md:pb-10"
          >
            {children}
          </main>
        </div>

        <BottomBar items={items} />
      </div>
    </NotificationStream>
  );
}

function Logo() {
  return (
    <span
      className="flex size-8 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground"
      aria-hidden
    >
      L
    </span>
  );
}

function SideLink({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const pathname = usePathname();
  const active = isActivePath(pathname, item.href);
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-11 items-center gap-3 rounded-md text-sm font-medium transition-colors',
        collapsed ? 'justify-center' : 'px-3',
        active
          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
          : 'text-sidebar-foreground hover:bg-muted hover:text-ink',
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      <span className={cn(collapsed && 'sr-only')}>{item.label}</span>
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}

export function RoleBadge({ role }: { role: string }) {
  return (
    <Badge variant="outline" className="border-primary/30 bg-secondary text-secondary-foreground">
      {role}
    </Badge>
  );
}

function TopBar() {
  const user = useUser();
  const { logout } = useAuth();
  const router = useRouter();

  const signOut = async () => {
    await logout();
    toast.success('You have been signed out');
    router.replace('/login');
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b bg-white/95 px-4 backdrop-blur sm:px-6">
      <div className="flex items-center gap-2 md:hidden">
        <Logo />
        <span className="font-semibold text-ink">Leave Portal</span>
      </div>
      <div className="hidden md:block" />
      <div className="flex items-center gap-1.5 sm:gap-3">
        <NotificationBell />
        <div className="hidden text-right sm:block">
          <p className="text-sm leading-tight font-medium text-ink">{user.name}</p>
          <p className="text-xs text-muted-foreground">{user.email}</p>
        </div>
        <RoleBadge role={user.role.name} />
        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex size-11 items-center justify-center rounded-full"
            aria-label="Account menu"
          >
            <Avatar className="size-9">
              <AvatarFallback className="bg-accent font-semibold text-accent-foreground">
                {initials(user.name)}
              </AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel>
              <span className="block font-medium text-ink">{user.name}</span>
              <span className="block text-xs font-normal text-muted-foreground">{user.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled>
              <UserRound /> {user.designation ?? 'Employee'}
              {user.department ? `, ${user.department}` : ''}
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11">
              <Link href="/profile">
                <UserRound /> Profile &amp; password
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onSelect={() => void signOut()}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

function BottomBar({ items }: { items: NavItem[] }) {
  const { primary, more } = splitForBottomBar(items);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const moreActive = more.some((m) => isActivePath(pathname, m.href));

  return (
    <nav
      className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t bg-white md:hidden"
      aria-label="Main navigation"
    >
      <ul className="flex">
        {primary.map((item) => {
          const Icon = item.icon;
          const active = isActivePath(pathname, item.href);
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <Icon className="size-5" aria-hidden />
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
        {more.length > 0 && (
          <li className="flex-1">
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={cn(
                'flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium',
                moreActive ? 'text-primary' : 'text-muted-foreground',
              )}
              aria-haspopup="dialog"
            >
              <MoreHorizontal className="size-5" aria-hidden />
              More
            </button>
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetContent side="bottom" className="rounded-t-xl pb-8">
                <SheetHeader>
                  <SheetTitle>More</SheetTitle>
                </SheetHeader>
                <div className="space-y-1 px-4">
                  {more.map((item) => {
                    const active = isActivePath(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex h-12 items-center gap-3 rounded-md px-3 text-sm font-medium',
                          active ? 'bg-accent text-accent-foreground' : 'text-ink hover:bg-muted',
                        )}
                      >
                        <item.icon className="size-5" aria-hidden />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </SheetContent>
            </Sheet>
          </li>
        )}
      </ul>
    </nav>
  );
}
