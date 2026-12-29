import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './components/AuthProvider';
import { Spinner } from './components/ui';

const TransferPage = lazy(() => import('./features/profile/TransferPage'));
const TransferInvitation = lazy(() => import('./features/profile/TransferInvitation'));
const AdminLayout = lazy(() =>
  import('./layouts/AdminLayout').then((m) => ({ default: m.AdminLayout })),
);
const RequestPage = lazy(() =>
  import('./pages/RequestPage').then((m) => ({ default: m.RequestPage })),
);
const ReviewPage = lazy(() =>
  import('./pages/ReviewPage').then((m) => ({ default: m.ReviewPage })),
);
const TrackPage = lazy(() => import('./pages/TrackPage').then((m) => ({ default: m.TrackPage })));
const ResubmissionPage = lazy(() =>
  import('./pages/ResubmissionPage').then((m) => ({ default: m.ResubmissionPage })),
);
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const PasswordRecoveryPage = lazy(() =>
  import('./pages/PasswordRecoveryPage').then((m) => ({ default: m.PasswordRecoveryPage })),
);
const PasswordResetPage = lazy(() =>
  import('./pages/PasswordRecoveryPage').then((m) => ({ default: m.PasswordResetPage })),
);
const AccountRecoveryPage = lazy(() =>
  import('./pages/AccountRecoveryPage').then((m) => ({ default: m.AccountRecoveryPage })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const DigitalRfpPrintPage = lazy(() =>
  import('./pages/DigitalRfpPrintPage').then((m) => ({ default: m.DigitalRfpPrintPage })),
);
const MonitoringPage = lazy(() =>
  import('./pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage })),
);
const ApprovalsPage = lazy(() =>
  import('./pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })),
);
const DocumentsPage = lazy(() =>
  import('./pages/DocumentsPage').then((m) => ({ default: m.DocumentsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const HolidayPage = lazy(() =>
  import('./pages/HolidayPage').then((m) => ({ default: m.HolidayPage })),
);
const ManualPage = lazy(() =>
  import('./pages/ManualPage').then((m) => ({ default: m.ManualPage })),
);
const PreviewFormsPage = lazy(() =>
  import('./pages/PreviewFormsPage').then((m) => ({ default: m.PreviewFormsPage })),
);
const AuditTrailPage = lazy(() =>
  import('./pages/AuditTrailPage').then((m) => ({ default: m.AuditTrailPage })),
);

const ITDashboardPage = lazy(() =>
  import('./pages/ITDashboardPage').then((m) => ({ default: m.ITDashboardPage })),
);
const DocumentRequirementsPage = lazy(() =>
  import('./pages/DocumentRequirementsPage').then((m) => ({
    default: m.DocumentRequirementsPage,
  })),
);

function RoleHome() {
  const { roles } = useAuth();
  return roles.includes('it_administrator') ? (
    <Navigate to="/admin/it" replace />
  ) : (
    <DashboardPage />
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense
          fallback={
            <div className="p-8 text-center">
              <Spinner />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<RequestPage />} />
            <Route path="/track/:token" element={<TrackPage />} />
            <Route path="/resubmit" element={<ResubmissionPage />} />
            <Route path="/review/:token" element={<ReviewPage />} />
            <Route path="/admin/head-transfer" element={<TransferInvitation />} />
            <Route path="/admin/login" element={<LoginPage />} />
            <Route path="/admin/forgot-password" element={<PasswordRecoveryPage />} />
            <Route path="/admin/recover-account" element={<AccountRecoveryPage />} />
            <Route path="/reset-password" element={<PasswordResetPage />} />
            <Route path="/admin/reset-password" element={<PasswordResetPage />} />
            <Route path="/admin/rfp/:id/print" element={<DigitalRfpPrintPage />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<RoleHome />} />
              <Route path="profile" element={<TransferPage />} />
              <Route path="it" element={<ITDashboardPage />} />
              <Route path="new-request" element={<RequestPage embedded />} />
              <Route path="monitoring" element={<MonitoringPage />} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="documents" element={<DocumentsPage />} />
              <Route path="document-requirements" element={<DocumentRequirementsPage />} />
              <Route path="holidays" element={<HolidayPage />} />
              <Route path="manual" element={<ManualPage />} />
              <Route path="preview-forms" element={<PreviewFormsPage />} />
              <Route path="account-management" element={<SettingsPage />} />
              <Route
                path="approver-management"
                element={<Navigate to="../account-management" replace />}
              />
              <Route
                path="approving-heads"
                element={<Navigate to="../account-management" replace />}
              />
              <Route path="audit-trail" element={<AuditTrailPage />} />
              <Route path="settings" element={<Navigate to="../account-management" replace />} />
            </Route>
            <Route
              path="*"
              element={
                <main className="grid min-h-screen place-items-center">
                  <div className="text-center">
                    <h1 className="text-3xl font-semibold">Page not found</h1>
                    <a href="/" className="mt-3 block text-blue-700">
                      Return home
                    </a>
                  </div>
                </main>
              }
            />
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  );
}
