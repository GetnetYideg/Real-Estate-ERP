import React, { Suspense, lazy } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { ErrorBoundary, OfflineBanner, ToastProvider } from '@/components/Feedback';
import { Button } from '@/components/ui/primitives';
import { OwnerLayout, StaffLayout, TenantLayout, VendorLayout } from '@/layouts/AppLayouts';
import { canRoleAccess, FINANCE_ROLES, getPortalHome, Role, STAFF_ROLES } from '@/routes/access';

const LoginPage = lazy(() => import('@/features/auth/AuthPages').then((m) => ({ default: m.LoginPage })));
const ActivateAccountPage = lazy(() => import('@/features/auth/AuthPages').then((m) => ({ default: m.ActivateAccountPage })));
const ForgotPasswordPage = lazy(() => import('@/features/auth/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('@/features/auth/AuthPages').then((m) => ({ default: m.ResetPasswordPage })));
const ProfilePage = lazy(() => import('@/features/auth/AuthPages').then((m) => ({ default: m.ProfilePage })));
const NotificationsPage = lazy(() => import('@/features/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));

const StaffDashboardPage = lazy(() => import('@/features/staff/StaffDashboardPage').then((m) => ({ default: m.StaffDashboardPage })));
const PropertiesPage = lazy(() => import('@/features/staff/CoreDataPages').then((m) => ({ default: m.PropertiesPage })));
const OwnersPage = lazy(() => import('@/features/staff/CoreDataPages').then((m) => ({ default: m.OwnersPage })));
const TenantsPage = lazy(() => import('@/features/staff/CoreDataPages').then((m) => ({ default: m.TenantsPage })));
const VendorsPage = lazy(() => import('@/features/staff/CoreDataPages').then((m) => ({ default: m.VendorsPage })));
const LeasesPage = lazy(() => import('@/features/staff/OperationsPages').then((m) => ({ default: m.LeasesPage })));
const BillingPage = lazy(() => import('@/features/staff/OperationsPages').then((m) => ({ default: m.BillingPage })));
const MaintenancePage = lazy(() => import('@/features/staff/OperationsPages').then((m) => ({ default: m.MaintenancePage })));
const FinancePage = lazy(() => import('@/features/staff/FinanceReportsAdminPages').then((m) => ({ default: m.FinancePage })));
const ReportsHubPage = lazy(() => import('@/features/staff/FinanceReportsAdminPages').then((m) => ({ default: m.ReportsHubPage })));
const AdminUsersPage = lazy(() => import('@/features/staff/FinanceReportsAdminPages').then((m) => ({ default: m.AdminUsersPage })));
const AdminAuditLogsPage = lazy(() => import('@/features/staff/FinanceReportsAdminPages').then((m) => ({ default: m.AdminAuditLogsPage })));
const AdminSettingsPage = lazy(() => import('@/features/staff/FinanceReportsAdminPages').then((m) => ({ default: m.AdminSettingsPage })));

const OwnerDashboardPage = lazy(() => import('@/features/portals/OwnerPortalPages').then((m) => ({ default: m.OwnerDashboardPage })));
const OwnerPropertiesPage = lazy(() => import('@/features/portals/OwnerPortalPages').then((m) => ({ default: m.OwnerPropertiesPage })));
const OwnerWorkOrdersPage = lazy(() => import('@/features/portals/OwnerPortalPages').then((m) => ({ default: m.OwnerWorkOrdersPage })));
const OwnerStatementsPage = lazy(() => import('@/features/portals/OwnerPortalPages').then((m) => ({ default: m.OwnerStatementsPage })));
const OwnerPayoutsPage = lazy(() => import('@/features/portals/OwnerPortalPages').then((m) => ({ default: m.OwnerPayoutsPage })));

const TenantHomePage = lazy(() => import('@/features/portals/TenantPortalPages').then((m) => ({ default: m.TenantHomePage })));
const TenantLeasePage = lazy(() => import('@/features/portals/TenantPortalPages').then((m) => ({ default: m.TenantLeasePage })));
const TenantInvoicesPage = lazy(() => import('@/features/portals/TenantPortalPages').then((m) => ({ default: m.TenantInvoicesPage })));
const TenantMaintenancePage = lazy(() => import('@/features/portals/TenantPortalPages').then((m) => ({ default: m.TenantMaintenancePage })));
const VendorJobsPage = lazy(() => import('@/features/portals/VendorPortalPages').then((m) => ({ default: m.VendorJobsPage })));

function FullScreenMessage({ code, title, description }: { code: string; title: string; description: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-6 text-center space-y-3">
      <div className="text-5xl font-bold text-primary">{code}</div>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      <Link to="/">
        <Button>Go Home</Button>
      </Link>
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, isInitializing } = useAuth();
  const location = useLocation();
  if (isInitializing) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Restoring session...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return <>{children}</>;
}

function RequireRole({ allowed, children }: { allowed: readonly Role[]; children: React.ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!canRoleAccess(user.role, allowed)) return <Navigate to="/403" replace />;
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, isInitializing } = useAuth();
  if (isInitializing) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={getPortalHome(user.role)} replace />;
}

export function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <OfflineBanner />
        <Suspense
          fallback={
            <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
              Loading...
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/activate" element={<ActivateAccountPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route
              path="/403"
              element={
                <FullScreenMessage
                  code="403"
                  title="Access Denied"
                  description="You do not have permission to view this page."
                />
              }
            />

            {/* Shared authenticated pages */}
            <Route
              path="/profile"
              element={
                <RequireAuth>
                  <ProfilePage />
                </RequireAuth>
              }
            />

            {/* Staff portal */}
            <Route
              path="/staff"
              element={
                <RequireAuth>
                  <RequireRole allowed={STAFF_ROLES}>
                    <StaffLayout />
                  </RequireRole>
                </RequireAuth>
              }
            >
              <Route path="dashboard" element={<StaffDashboardPage />} />
              <Route path="properties" element={<PropertiesPage />} />
              <Route path="owners" element={<OwnersPage />} />
              <Route path="tenants" element={<TenantsPage />} />
              <Route path="leases" element={<LeasesPage />} />
              <Route path="billing" element={<BillingPage />} />
              <Route path="maintenance" element={<MaintenancePage />} />
              <Route path="vendors" element={<VendorsPage />} />
              <Route
                path="finance"
                element={
                  <RequireRole allowed={FINANCE_ROLES}>
                    <FinancePage />
                  </RequireRole>
                }
              />
              <Route path="reports" element={<ReportsHubPage />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route
                path="admin/users"
                element={
                  <RequireRole allowed={['ADMIN']}>
                    <AdminUsersPage />
                  </RequireRole>
                }
              />
              <Route
                path="admin/audit-logs"
                element={
                  <RequireRole allowed={['ADMIN']}>
                    <AdminAuditLogsPage />
                  </RequireRole>
                }
              />
              <Route
                path="admin/settings"
                element={
                  <RequireRole allowed={['ADMIN']}>
                    <AdminSettingsPage />
                  </RequireRole>
                }
              />
            </Route>

            {/* Owner portal */}
            <Route
              path="/owner"
              element={
                <RequireAuth>
                  <RequireRole allowed={['OWNER']}>
                    <OwnerLayout />
                  </RequireRole>
                </RequireAuth>
              }
            >
              <Route path="dashboard" element={<OwnerDashboardPage />} />
              <Route path="properties" element={<OwnerPropertiesPage />} />
              <Route path="work-orders" element={<OwnerWorkOrdersPage />} />
              <Route path="statements" element={<OwnerStatementsPage />} />
              <Route path="payouts" element={<OwnerPayoutsPage />} />
              <Route path="notifications" element={<NotificationsPage />} />
            </Route>

            {/* Tenant portal */}
            <Route
              path="/tenant"
              element={
                <RequireAuth>
                  <RequireRole allowed={['TENANT']}>
                    <TenantLayout />
                  </RequireRole>
                </RequireAuth>
              }
            >
              <Route path="home" element={<TenantHomePage />} />
              <Route path="lease" element={<TenantLeasePage />} />
              <Route path="invoices" element={<TenantInvoicesPage />} />
              <Route path="maintenance" element={<TenantMaintenancePage />} />
              <Route path="notifications" element={<NotificationsPage />} />
            </Route>

            {/* Vendor portal */}
            <Route
              path="/vendor"
              element={
                <RequireAuth>
                  <RequireRole allowed={['VENDOR']}>
                    <VendorLayout />
                  </RequireRole>
                </RequireAuth>
              }
            >
              <Route path="jobs" element={<VendorJobsPage />} />
              <Route path="notifications" element={<NotificationsPage />} />
            </Route>

            <Route
              path="*"
              element={
                <FullScreenMessage
                  code="404"
                  title="Page Not Found"
                  description="The requested page could not be found."
                />
              }
            />
          </Routes>
        </Suspense>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
