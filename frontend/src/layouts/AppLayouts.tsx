import { useState } from 'react';
import { Building2, LogOut, Menu, Moon, Sun, User, X } from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { getDisplayName, useAuth } from '@/auth/AuthContext';
import { GlobalSearch } from '@/components/GlobalSearch';
import { Button } from '@/components/ui/primitives';
import { NotificationBell } from '@/features/notifications/NotificationBell';
import { messages } from '@/lib/messages';
import {
  canRoleAccess,
  NavItem,
  OWNER_NAV_ITEMS,
  STAFF_NAV_ITEMS,
  TENANT_NAV_ITEMS,
  VENDOR_NAV_ITEMS,
} from '@/routes/access';

function useTheme() {
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false,
  );
  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
  };
  return { dark, toggle };
}

function DemoBanner() {
  if (import.meta.env.VITE_DEMO_MODE !== 'true') return null;
  return (
    <div className="bg-indigo-600 px-3 py-1 text-center text-xs font-medium text-white no-print">
      {messages.demoBanner}
    </div>
  );
}

export function StaffLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { dark, toggle } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (!user) return null;

  const allowedItems = STAFF_NAV_ITEMS.filter((item) => canRoleAccess(user.role, item.roles));
  const groups = Array.from(new Set(allowedItems.map((i) => i.group)));

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const renderLinks = () => (
    <nav aria-label="Staff navigation" className="space-y-4 p-3">
      {groups.map((group) => (
        <div key={group}>
          <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {group}
          </div>
          <div className="space-y-0.5">
            {allowedItems
              .filter((i) => i.group === group)
              .map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `block rounded-md px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'text-foreground hover:bg-accent'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <DemoBanner />
      <div className="flex flex-1">
        <aside className="hidden w-60 shrink-0 border-r bg-card md:block">
          <div className="flex h-14 items-center gap-2 border-b px-4 font-bold">
            <Building2 className="h-5 w-5 text-primary" />
            <span>{messages.appName}</span>
          </div>
          {renderLinks()}
        </aside>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <div className="w-64 border-r bg-card shadow-xl">
              <div className="flex h-14 items-center justify-between border-b px-4 font-bold">
                <span>{messages.appName}</span>
                <Button variant="ghost" size="icon" aria-label="Close menu" onClick={() => setMobileOpen(false)}>
                  <X className="h-5 w-5" />
                </Button>
              </div>
              {renderLinks()}
            </div>
            <div className="flex-1 bg-black/40" onClick={() => setMobileOpen(false)} />
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center justify-between gap-3 border-b bg-card px-4">
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                aria-label="Open menu"
                onClick={() => setMobileOpen(true)}
              >
                <Menu className="h-5 w-5" />
              </Button>
              <GlobalSearch />
            </div>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Toggle color theme" onClick={toggle}>
                {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>
              <NotificationBell role={user.role} />
              <Link to="/profile">
                <Button variant="ghost" size="sm" aria-label="Profile">
                  <User className="h-4 w-4" />
                  <span className="hidden sm:inline">{getDisplayName(user)}</span>
                </Button>
              </Link>
              <Button variant="ghost" size="icon" aria-label="Log out" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </header>

          <main className="flex-1 p-4 md:p-6">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

function SimplePortalLayout({ items, title }: { items: readonly NavItem[]; title: string }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { dark, toggle } = useTheme();
  if (!user) return null;

  return (
    <div className="flex min-h-screen flex-col pb-16 md:pb-0">
      <DemoBanner />
      <header className="flex h-14 items-center justify-between border-b bg-card px-4">
        <div className="flex items-center gap-4">
          <Link to={items[0]?.to ?? '/'} className="flex items-center gap-2 font-bold">
            <Building2 className="h-5 w-5 text-primary" />
            <span>{title}</span>
          </Link>
          <nav className="hidden gap-1 md:flex" aria-label={`${title} navigation`}>
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm ${
                    isActive ? 'bg-primary text-primary-foreground font-medium' : 'hover:bg-accent'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Toggle color theme" onClick={toggle}>
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <NotificationBell role={user.role} />
          <Link to="/profile">
            <Button variant="ghost" size="icon" aria-label="Profile">
              <User className="h-4 w-4" />
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Log out"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-6">
        <Outlet />
      </main>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex justify-around border-t bg-card py-2 md:hidden no-print"
      >
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `px-2 py-1 text-xs ${isActive ? 'font-semibold text-primary' : 'text-muted-foreground'}`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export const OwnerLayout = () => <SimplePortalLayout items={OWNER_NAV_ITEMS} title="Owner Portal" />;
export const TenantLayout = () => <SimplePortalLayout items={TENANT_NAV_ITEMS} title="Tenant Portal" />;
export const VendorLayout = () => <SimplePortalLayout items={VENDOR_NAV_ITEMS} title="Vendor Portal" />;
