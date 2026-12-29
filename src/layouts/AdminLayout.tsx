import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarDays,
  BarChart3,
  CheckSquare,
  FileStack,
  ServerCog,
  History,
  BookOpen,
  Files,
  ClipboardList,
  LogOut,
  Menu,
  Pencil,
  ArrowRightLeft,
  ChevronDown,
  Table2,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../components/AuthProvider';
import { supabase } from '../lib/supabase';
import { post } from '../lib/api';
import { Spinner } from '../components/ui';
import { ThemeToggle } from '../components/ThemeToggle';
import { EditNameModal } from '../features/profile/EditNameModal';
import { StaffChatWidget } from '../features/chat/StaffChatWidget';
import type { Role } from '../types';

type NavigationItem = {
  to: string;
  label: string;
  description: string;
  group: 'Workspace' | 'Administration' | 'IT Operations';
  icon: LucideIcon;
  allowedRoles?: Role[];
};

const navigationItems: NavigationItem[] = [
  {
    to: '/admin/it',
    label: 'IT Dashboard',
    description: 'User overview, services and security',
    group: 'IT Operations',
    icon: ServerCog,
    allowedRoles: ['it_administrator'],
  },
  {
    to: '/admin',
    label: 'Overview',
    description: 'Performance and request health',
    group: 'Workspace',
    icon: BarChart3,
  },
  {
    to: '/admin/monitoring',
    label: 'RFP requests',
    description: 'Search and inspect live records',
    group: 'Workspace',
    icon: Table2,
  },
  {
    to: '/admin/approvals',
    label: 'Approval queue',
    description: 'Finance actions and SLA stages',
    group: 'Workspace',
    icon: CheckSquare,
  },
  {
    to: '/admin/preview-forms',
    label: 'Preview Forms',
    description: 'Dedicated form and email samples',
    group: 'Workspace',
    icon: Files,
  },
  {
    to: '/admin/document-requirements',
    label: 'Document Requirements',
    description: 'Reference checklist and hard-copy rules by request type',
    group: 'Workspace',
    icon: ClipboardList,
    allowedRoles: [
      'super_administrator',
      'department_approver',
      'finance_reviewer',
      'it_administrator',
    ],
  },
  {
    to: '/admin/audit-trail',
    label: 'Audit trail',
    description: 'Recorded system activity',
    group: 'IT Operations',
    icon: History,
    allowedRoles: ['it_administrator'],
  },
  {
    to: '/admin/documents',
    label: 'Documents',
    description: 'Supporting files and records',
    group: 'Workspace',
    icon: FileStack,
    allowedRoles: ['super_administrator', 'finance_reviewer'],
  },
  {
    to: '/admin/holidays',
    label: 'Holiday calendar',
    description: 'Non-working dates and Finance deadlines',
    group: 'Administration',
    icon: CalendarDays,
    allowedRoles: [
      'finance_head',
      'super_administrator',
      'finance_reviewer',
      'department_approver',
      'it_administrator',
    ],
  },
  {
    to: '/admin/account-management',
    label: 'Account Management',
    description: 'Finance members and department heads',
    group: 'Administration',
    icon: Users,
    allowedRoles: ['super_administrator'],
  },
];

const roleLabels: Record<Role, string> = {
  super_administrator: 'Finance Head',
  finance_head: 'Finance Head',
  department_approver: 'Department Head',
  finance_reviewer: 'Finance Member',
  it_administrator: 'IT Administrator',
};

function canViewNavigationItem(item: NavigationItem, roles: Role[]) {
  if (roles.includes('it_administrator')) {
    return Boolean(item.allowedRoles?.includes('it_administrator'));
  }
  return !item.allowedRoles || roles.some((role) => item.allowedRoles?.includes(role));
}

function initials(name?: string | null) {
  return (name || 'Staff account')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

export function AdminLayout() {
  const { session, roles, identity, loading, loadError, refresh } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [sidebarHovered, setSidebarHovered] = useState(false);
  // The desktop rail is transient: clicking must not pin it open.
  const collapsed = true;
  const [editingName, setEditingName] = useState(false);
  const [desktopNavigation, setDesktopNavigation] = useState(
    () => window.matchMedia('(min-width: 1280px)').matches,
  );
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const navigationDropdownRef = useRef<HTMLDivElement>(null);
  const isIT = roles.includes('it_administrator');

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1280px)');
    const onChange = () => {
      setDesktopNavigation(media.matches);
      setOpen(false);
      setSidebarHovered(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (desktopNavigation || !open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        navigationDropdownRef.current &&
        !navigationDropdownRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, [desktopNavigation, open]);

  useEffect(() => {
    setOpen(false);
    setProfileMenuOpen(false);
    setSidebarHovered(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, [profileMenuOpen]);

  const toggleSidebar = () => {
    if (desktopNavigation) {
      // Keep the desktop rail a temporary preview instead of pinning it.
      setSidebarHovered(true);
    } else {
      // Do not open the off-canvas drawer on hover. At high browser zoom,
      // hover can move the drawer over the trigger before the click fires.
      setOpen((current) => !current);
    }
  };
  const sidebarPeeked = desktopNavigation && collapsed && sidebarHovered;
  const navigationExpanded = !desktopNavigation || !collapsed || sidebarPeeked;

  useEffect(() => {
    if (!session || !roles.length) return;
    const heartbeat = () => {
      if (document.visibilityState !== 'visible') return;
      void post('presence', { action: 'heartbeat', path: location.pathname }).catch(() => {});
    };
    heartbeat();
    let timer: number | undefined;
    const startHeartbeat = () => {
      if (document.visibilityState === 'visible' && timer === undefined) {
        timer = window.setInterval(heartbeat, 60_000);
      }
    };
    const stopHeartbeat = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') startHeartbeat();
      else stopHeartbeat();
    };
    startHeartbeat();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopHeartbeat();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [session, roles, location.pathname]);

  const signOut = async () => {
    // Keep activity logging best-effort and nonblocking. Sending the captured
    // access token directly avoids reading the session while it is being cleared.
    if (session) {
      void fetch('/api/presence', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: 'logout', path: location.pathname }),
        keepalive: true,
      }).catch(() => {});
    }

    try {
      // Only this browser needs to sign out; don't delay routing on a
      // network-wide session revocation or an activity-monitoring request.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
      navigate('/admin/login', { replace: true });
    } catch {
      window.alert('Unable to sign out. Please try again.');
    }
  };

  const availableItems = useMemo(
    () => navigationItems.filter((item) => canViewNavigationItem(item, roles)),
    [roles],
  );
  const currentItem =
    [...availableItems]
      .sort((a, b) => b.to.length - a.to.length)
      .find((item) =>
        item.to === '/admin'
          ? location.pathname === item.to
          : location.pathname.startsWith(item.to),
      ) || availableItems[0];
  const primaryRole = roles[0];
  const pageTitle =
    location.pathname === '/admin/profile'
      ? 'Account profile'
      : location.pathname === '/admin/manual'
        ? isIT
          ? 'IT Technical Manual'
          : 'User Manual'
        : currentItem?.label || 'RFP workspace';

  if (loading)
    return (
      <div className="grid min-h-screen place-items-center">
        <Spinner />
      </div>
    );
  if (!session) return <Navigate to="/admin/login" replace />;
  if (loadError)
    return (
      <main className="grid min-h-screen place-items-center p-6 text-center">
        <div className="max-w-md">
          <h1 className="text-xl font-semibold">Workspace unavailable</h1>
          <p className="mt-2 text-slate-500">
            We could not load your account permissions. Check your connection and try again.
          </p>
          <button className="btn btn-primary mt-4" onClick={() => void refresh()}>
            Retry connection
          </button>
        </div>
      </main>
    );
  if (!roles.length)
    return (
      <div className="grid min-h-screen place-items-center p-6 text-center">
        <div>
          <h1 className="text-xl font-semibold">Access not assigned</h1>
          <p className="mt-2 text-slate-500">
            Your account is signed in but has no RFP role. Ask the Finance Head to grant access.
          </p>
          <button className="btn btn-secondary mt-4" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );

  if (
    isIT &&
    ![
      '/admin',
      '/admin/it',
      '/admin/audit-trail',
      '/admin/manual',
      '/admin/holidays',
      '/admin/document-requirements',
    ].includes(location.pathname)
  ) {
    return <Navigate to="/admin/it" replace />;
  }

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <div className={`admin-shell min-h-screen ${collapsed ? 'admin-shell-collapsed' : ''}`}>
        <aside
          id="staff-sidebar"
          className={`admin-sidebar fixed inset-y-0 left-0 z-30 flex flex-col overflow-hidden ${collapsed ? 'admin-sidebar-is-collapsed' : ''} ${sidebarPeeked ? 'admin-sidebar-is-peeked' : ''}`}
          inert={!desktopNavigation}
          onMouseEnter={() => {
            if (desktopNavigation) setSidebarHovered(true);
          }}
          onMouseLeave={() => {
            setSidebarHovered(false);
          }}
        >
          <div className="admin-brand flex h-[5.25rem] shrink-0 items-center px-3">
            <button
              type="button"
              className="admin-navigation-trigger admin-navigation-desktop focus-ring"
              onClick={toggleSidebar}
              aria-label={navigationExpanded ? 'Close navigation' : 'Open navigation'}
              title={navigationExpanded ? 'Close navigation' : 'Open navigation'}
              aria-expanded={navigationExpanded}
              aria-controls="staff-sidebar"
            >
              <Menu size={20} aria-hidden="true" />
            </button>

            <Link
              to="/admin"
              className="admin-brand-link flex min-w-0 items-center gap-3 px-2"
              onClick={() => setOpen(false)}
            >
              <span className="admin-brand-mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span className="min-w-0">
                <strong className="block truncate text-sm tracking-wide">RFP CONTROL</strong>
                <small className="block text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-slate-400">
                  {isIT ? 'IT operations' : 'Finance operations'}
                </small>
              </span>
            </Link>
          </div>

          <nav
            id="staff-navigation"
            className="admin-sidebar-navigation min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 pb-3 pt-4"
            aria-label="Staff navigation"
          >
            {(['IT Operations', 'Workspace', 'Administration'] as const).map((group) => {
              const items = availableItems.filter((item) => item.group === group);
              if (!items.length) return null;
              return (
                <div className="mb-5" key={group}>
                  <p className="admin-nav-label">{group}</p>
                  <div className="space-y-1">
                    {items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          end={item.to === '/admin'}
                          onClick={() => setOpen(false)}
                          aria-label={
                            desktopNavigation && collapsed && !sidebarPeeked
                              ? item.label
                              : undefined
                          }
                          title={
                            desktopNavigation && collapsed && !sidebarPeeked
                              ? item.label
                              : undefined
                          }
                          className={({ isActive }) =>
                            `admin-sidebar-link ${isActive ? 'admin-sidebar-link-active' : ''}`
                          }
                        >
                          <span className="admin-nav-icon">
                            <Icon size={18} />
                          </span>
                          <span className="min-w-0">
                            <strong className="block truncate">{item.label}</strong>
                            <small className="block truncate">{item.description}</small>
                          </span>
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          <div className="admin-sidebar-footer shrink-0 p-3">
            <NavLink
              to="/admin/manual"
              onClick={() => setOpen(false)}
              aria-label={
                desktopNavigation && collapsed && !sidebarPeeked ? 'User Manual' : undefined
              }
              title={desktopNavigation && collapsed && !sidebarPeeked ? 'User Manual' : undefined}
              className={({ isActive }) =>
                `admin-sidebar-link w-full ${isActive ? 'admin-sidebar-link-active' : ''}`
              }
            >
              <span className="admin-nav-icon">
                <BookOpen size={18} />
              </span>
              <span className="min-w-0">
                <strong className="block truncate">
                  {isIT ? 'IT Technical Manual' : 'User Manual'}
                </strong>
                <small className="block truncate">
                  {isIT
                    ? 'Systems, access and troubleshooting'
                    : 'Guides, FAQs and troubleshooting'}
                </small>
              </span>
            </NavLink>
          </div>
        </aside>

        <div className="admin-content transition-all">
          <header className="admin-topbar flex min-h-[5.25rem] items-center gap-3 px-4 sm:gap-4 lg:px-6">
            <div
              className="admin-navigation-dropdown relative shrink-0"
              ref={navigationDropdownRef}
            >
              <button
                type="button"
                className="admin-dropdown-trigger focus-ring"
                onClick={() => setOpen((current) => !current)}
                aria-label="Navigation menu"
                aria-expanded={open}
                aria-haspopup="menu"
                aria-controls="staff-navigation-dropdown"
              >
                <ChevronDown size={22} aria-hidden="true" className="admin-dropdown-chevron" />
              </button>
              {open && !desktopNavigation && (
                <nav
                  id="staff-navigation-dropdown"
                  className="admin-dropdown-panel"
                  aria-label="Staff navigation menu"
                >
                  {(['IT Operations', 'Workspace', 'Administration'] as const).map((group) => {
                    const items = availableItems.filter((item) => item.group === group);
                    if (!items.length) return null;
                    return (
                      <div key={group} className="admin-dropdown-group">
                        <p className="admin-dropdown-heading">{group}</p>
                        {items.map((item) => {
                          const Icon = item.icon;
                          return (
                            <NavLink
                              key={item.to}
                              to={item.to}
                              end={item.to === '/admin'}
                              onClick={() => setOpen(false)}
                              className={({ isActive }) =>
                                `admin-dropdown-link ${isActive ? 'admin-dropdown-link-active' : ''}`
                              }
                            >
                              <Icon size={17} aria-hidden="true" />
                              <span>{item.label}</span>
                            </NavLink>
                          );
                        })}
                      </div>
                    );
                  })}
                  <div className="admin-dropdown-group border-t border-slate-200">
                    <NavLink
                      to="/admin/manual"
                      onClick={() => setOpen(false)}
                      className={({ isActive }) =>
                        `admin-dropdown-link ${isActive ? 'admin-dropdown-link-active' : ''}`
                      }
                    >
                      <BookOpen size={17} aria-hidden="true" />
                      <span>{isIT ? 'IT Technical Manual' : 'User Manual'}</span>
                    </NavLink>
                  </div>
                </nav>
              )}
            </div>
            <div className="admin-topbar-title min-w-0 flex-1">
              <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">
                {pageTitle}
              </h1>
            </div>
            <div className="admin-topbar-actions ml-auto flex min-w-0 shrink-0 items-center gap-2">
              <ThemeToggle compact />
              <div className="admin-account relative" ref={profileMenuRef}>
                <button
                  type="button"
                  className="admin-account-trigger focus-ring"
                  aria-label="Account and profile settings"
                  aria-expanded={profileMenuOpen}
                  aria-controls="admin-account-menu"
                  onClick={() => setProfileMenuOpen((current) => !current)}
                  title="Account and profile"
                >
                  <span className="admin-account-avatar">{initials(identity?.fullName)}</span>
                  <span className="admin-account-copy hidden min-w-0 lg:block">
                    <strong className="block truncate">
                      {identity?.fullName || 'Staff account'}
                    </strong>
                    <small className="block truncate">
                      {primaryRole ? roleLabels[primaryRole] : 'Staff'}
                    </small>
                  </span>
                  <ChevronDown className="admin-account-chevron hidden sm:block" size={16} />
                </button>
                {profileMenuOpen && (
                  <div
                    id="admin-account-menu"
                    className="admin-account-popover"
                    aria-label="Account actions"
                  >
                    <div className="admin-account-summary">
                      <strong className="block truncate">
                        {identity?.fullName || 'Staff account'}
                      </strong>
                      <p className="truncate text-xs text-slate-500">{identity?.email}</p>
                      <p className="mt-1 text-xs font-semibold text-emerald-700">
                        {primaryRole ? roleLabels[primaryRole] : 'Staff'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="admin-account-action"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setEditingName(true);
                      }}
                    >
                      <Pencil size={17} />
                      Edit profile
                    </button>
                    {!isIT &&
                      roles.some(
                        (r) => r === 'department_approver' || r === 'super_administrator',
                      ) && (
                        <Link
                          className="admin-account-action"
                          to="/admin/profile"
                          onClick={() => setProfileMenuOpen(false)}
                        >
                          <ArrowRightLeft size={17} />
                          Transfer role
                        </Link>
                      )}
                    <button
                      type="button"
                      className="admin-account-action admin-account-signout"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void signOut();
                      }}
                    >
                      <LogOut size={17} />
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>
          <main
            id="main-content"
            tabIndex={-1}
            className="page-enter mx-auto w-full max-w-[100rem] p-4 sm:p-6 lg:p-8"
          >
            <Outlet />
          </main>
        </div>
      </div>
      <StaffChatWidget />
      {editingName && identity && (
        <EditNameModal
          currentName={identity.fullName}
          currentEmail={identity.email}
          onClose={() => setEditingName(false)}
          onSaved={refresh}
          canChangeEmail={roles.includes('department_approver')}
        />
      )}
    </>
  );
}
