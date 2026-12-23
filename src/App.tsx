import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminShell } from './components/AdminShell';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/OfflineBanner';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminCommunitiesPage } from './pages/admin/AdminCommunitiesPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminLoginPage } from './pages/admin/AdminLoginPage';
import { AdminPwaPage } from './pages/admin/AdminPwaPage';
import { AdminReportsPage } from './pages/admin/AdminReportsPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { AdminSupportPage } from './pages/admin/AdminSupportPage';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { AdminVerificationPage } from './pages/admin/AdminVerificationPage';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/AuthPages';
import { BlockedUsersPage } from './pages/BlockedUsersPage';
import { CallsPage } from './pages/CallsPage';
import { ChatsPage } from './pages/ChatsPage';
import { CommunitiesPage } from './pages/CommunitiesPage';
import { ContactsPage } from './pages/ContactsPage';
import { HelpSupportPage } from './pages/HelpSupportPage';
import { InstallCenterPage } from './pages/InstallCenterPage';
import { LandingPage } from './pages/LandingPage';
import { AboutPage, PrivacyPage, TermsPage } from './pages/LegalPages';
import { LinkDeviceWebPage } from './pages/LinkDeviceWebPage';
import { LinkedDevicesPage } from './pages/LinkedDevicesPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { ProfilePage } from './pages/ProfilePage';
import { PublicProfilePage } from './pages/PublicProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { UpdatesPage } from './pages/UpdatesPage';
import { VerifyOtpPage } from './pages/VerifyOtpPage';

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BrowserRouter>
              <Routes>
                {/* Public pages */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/verify-otp" element={<VerifyOtpPage />} />
                <Route path="/link-device" element={<LinkDeviceWebPage />} />
                <Route path="/help" element={<HelpSupportPage publicMode />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/u/:username" element={<PublicProfilePage />} />

                {/* Unlisted direct App Download / PWA link */}
                <Route path="/app" element={<InstallCenterPage />} />
                <Route path="/install" element={<Navigate to="/app" replace />} />
                <Route path="/app/install" element={<Navigate to="/app" replace />} />

                {/* Protected authenticated user application (exact 5 primary tabs) */}
                <Route element={<AppShell />}>
                  <Route path="/app/onboarding" element={<OnboardingPage />} />
                  <Route path="/app/chats" element={<ChatsPage />} />
                  <Route path="/app/chats/:conversationId" element={<ChatsPage />} />
                  <Route path="/app/updates" element={<UpdatesPage />} />
                  <Route path="/app/updates/create" element={<UpdatesPage />} />
                  <Route path="/app/updates/:storyId" element={<UpdatesPage />} />
                  <Route path="/app/calls" element={<CallsPage />} />
                  <Route path="/app/calls/:callId" element={<CallsPage />} />
                  <Route path="/app/communities" element={<CommunitiesPage />} />
                  <Route path="/app/communities/:communityId" element={<CommunitiesPage />} />
                  <Route path="/app/communities/:communityId/channels/:channelId" element={<CommunitiesPage />} />
                  <Route path="/app/profile" element={<ProfilePage />} />
                  <Route path="/app/profile/:username" element={<ProfilePage />} />
                  <Route path="/app/search" element={<SearchPage />} />
                  <Route path="/app/notifications" element={<NotificationsPage />} />
                  <Route path="/app/contacts" element={<ContactsPage />} />
                  <Route path="/app/blocked" element={<BlockedUsersPage />} />
                  <Route path="/app/linked-devices" element={<LinkedDevicesPage />} />
                  <Route path="/app/help" element={<HelpSupportPage />} />
                  <Route path="/app/settings" element={<SettingsPage />} />
                  <Route path="/app/settings/:section" element={<SettingsPage />} />
                </Route>

                {/* Separate Protected Admin Panel */}
                <Route path="/admin/login" element={<AdminLoginPage />} />
                <Route path="/admin" element={<AdminShell />}>
                  <Route index element={<Navigate to="/admin/dashboard" replace />} />
                  <Route path="dashboard" element={<AdminDashboardPage />} />
                  <Route path="users" element={<AdminUsersPage />} />
                  <Route path="support" element={<AdminSupportPage />} />
                  <Route path="reports" element={<AdminReportsPage />} />
                  <Route path="communities" element={<AdminCommunitiesPage />} />
                  <Route path="verification" element={<AdminVerificationPage />} />
                  <Route path="pwa" element={<AdminPwaPage />} />
                  <Route path="settings" element={<AdminSettingsPage />} />
                  <Route path="audit-logs" element={<AdminAuditLogsPage />} />
                </Route>

                {/* Fallback */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              <OfflineBanner />
            </BrowserRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
