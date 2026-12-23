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
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { AdminVerificationPage } from './pages/admin/AdminVerificationPage';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/AuthPages';
import { BlockedUsersPage } from './pages/BlockedUsersPage';
import { CallsPage } from './pages/CallsPage';
import { ChatsPage } from './pages/ChatsPage';
import { CommunitiesPage } from './pages/CommunitiesPage';
import { ContactsPage } from './pages/ContactsPage';
import { InstallCenterPage } from './pages/InstallCenterPage';
import { LandingPage } from './pages/LandingPage';
import { AboutPage, PrivacyPage, TermsPage } from './pages/LegalPages';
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
                <Route path="/install" element={<InstallCenterPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/u/:username" element={<PublicProfilePage />} />

                {/* Protected authenticated user application (exact 5 primary tabs) */}
                <Route path="/app" element={<AppShell />}>
                  <Route index element={<Navigate to="/app/chats" replace />} />
                  <Route path="onboarding" element={<OnboardingPage />} />
                  <Route path="chats" element={<ChatsPage />} />
                  <Route path="chats/:conversationId" element={<ChatsPage />} />
                  <Route path="updates" element={<UpdatesPage />} />
                  <Route path="updates/create" element={<UpdatesPage />} />
                  <Route path="updates/:storyId" element={<UpdatesPage />} />
                  <Route path="calls" element={<CallsPage />} />
                  <Route path="calls/:callId" element={<CallsPage />} />
                  <Route path="communities" element={<CommunitiesPage />} />
                  <Route path="communities/:communityId" element={<CommunitiesPage />} />
                  <Route path="communities/:communityId/channels/:channelId" element={<CommunitiesPage />} />
                  <Route path="profile" element={<ProfilePage />} />
                  <Route path="profile/:username" element={<ProfilePage />} />
                  <Route path="search" element={<SearchPage />} />
                  <Route path="notifications" element={<NotificationsPage />} />
                  <Route path="contacts" element={<ContactsPage />} />
                  <Route path="blocked" element={<BlockedUsersPage />} />
                  <Route path="install" element={<InstallCenterPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="settings/:section" element={<SettingsPage />} />
                </Route>

                {/* Separate Protected Admin Panel */}
                <Route path="/admin/login" element={<AdminLoginPage />} />
                <Route path="/admin" element={<AdminShell />}>
                  <Route index element={<Navigate to="/admin/dashboard" replace />} />
                  <Route path="dashboard" element={<AdminDashboardPage />} />
                  <Route path="users" element={<AdminUsersPage />} />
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
