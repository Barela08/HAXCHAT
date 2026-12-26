import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { AdminShell } from './components/AdminShell';
import { AppLockGate } from './components/AppLockGate';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineBanner } from './components/OfflineBanner';
import { SeoManager } from './components/SeoManager';
import { SessionLogoutModal } from './components/SessionLogoutModal';
import { AppLockProvider } from './contexts/AppLockContext';
import { AuthProvider } from './contexts/AuthContext';
import { ConfirmProvider } from './contexts/ConfirmContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminCommunitiesPage } from './pages/admin/AdminCommunitiesPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminDatabaseSyncPage } from './pages/admin/AdminDatabaseSyncPage';
import { AdminEmailsPage } from './pages/admin/AdminEmailsPage';
import { AdminFeedbackPage } from './pages/admin/AdminFeedbackPage';
import { AdminLoginPage } from './pages/admin/AdminLoginPage';
import { AdminPrivacyPage } from './pages/admin/AdminPrivacyPage';
import { AdminPwaPage } from './pages/admin/AdminPwaPage';
import { AdminReportsPage } from './pages/admin/AdminReportsPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { AdminSupportPage } from './pages/admin/AdminSupportPage';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { AdminVerificationPage } from './pages/admin/AdminVerificationPage';
import { ForgotPasswordPage, LoginPage, RegisterPage, VerifyEmailPage } from './pages/AuthPages';
import { BlockedUsersPage } from './pages/BlockedUsersPage';
import { BrandIdentityPage } from './pages/BrandIdentityPage';
import { CallsPage } from './pages/CallsPage';
import { ChatsPage } from './pages/ChatsPage';
import { CommunitiesPage } from './pages/CommunitiesPage';
import { ContactsPage } from './pages/ContactsPage';
import { DataRightsPage } from './pages/DataRightsPage';
import { FeedbackPage } from './pages/FeedbackPage';
import { FindContactsPage } from './pages/FindContactsPage';
import { GrievancePage } from './pages/GrievancePage';
import { HelpSupportPage } from './pages/HelpSupportPage';
import { InstallCenterPage } from './pages/InstallCenterPage';
import { LandingPage } from './pages/LandingPage';
import { AboutPage, PrivacyPage, TermsPage } from './pages/LegalPages';
import { LinkDeviceWebPage } from './pages/LinkDeviceWebPage';
import { LinkedDevicesPage } from './pages/LinkedDevicesPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { ProfilePage } from './pages/ProfilePage';
import { PublicProfilePage } from './pages/PublicProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { ShareLinkPage } from './pages/ShareLinkPage';
import { ShareQrPage } from './pages/ShareQrPage';
import { UpdatesPage } from './pages/UpdatesPage';
import { VerifyOtpPage } from './pages/VerifyOtpPage';

function JoinInviteRedirect() {
  const { inviteCode = '' } = useParams<{ inviteCode?: string }>();
  const clean = inviteCode.trim().toUpperCase();
  if (!clean) return <Navigate to="/app/groups" replace />;
  return <Navigate to={`/app/join/${encodeURIComponent(clean)}`} replace />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <ConfirmProvider>
            <AuthProvider>
              <AppLockProvider>
                <BrowserRouter>
              <SeoManager />
              <Routes>
                {/* Public pages */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/verify-otp" element={<VerifyOtpPage />} />
                <Route path="/help" element={<HelpSupportPage publicMode />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/brand" element={<BrandIdentityPage />} />
                <Route path="/design-system" element={<Navigate to="/brand" replace />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/terms" element={<TermsPage />} />
                <Route path="/u/:username" element={<PublicProfilePage />} />

                {/* Standalone direct-only Linked Device QR pairing page (no public links) */}
                <Route path="/webhaxchat" element={<LinkDeviceWebPage />} />
                <Route path="/webhaxchat/" element={<LinkDeviceWebPage />} />

                {/* Standalone public App Download / Install page (no login required, hidden from nav) */}
                <Route path="/haxchatinstall" element={<InstallCenterPage />} />
                <Route path="/haxchatinstall/" element={<InstallCenterPage />} />
                <Route path="/app/install" element={<InstallCenterPage />} />
                <Route path="/app/install/" element={<InstallCenterPage />} />
                <Route path="/HAXCHATINSTALL" element={<Navigate to="/haxchatinstall" replace />} />
                <Route path="/HaxchatInstall" element={<Navigate to="/haxchatinstall" replace />} />
                <Route path="/install" element={<Navigate to="/haxchatinstall" replace />} />
                <Route path="/download" element={<Navigate to="/haxchatinstall" replace />} />

                {/* Short WhatsApp-style invite link routes */}
                <Route path="/join/:inviteCode" element={<JoinInviteRedirect />} />
                <Route path="/join/g/:inviteCode" element={<JoinInviteRedirect />} />
                <Route path="/app/join/g/:inviteCode" element={<JoinInviteRedirect />} />

                {/* Default /app entry redirects into protected chats */}
                <Route path="/app" element={<Navigate to="/app/chats" replace />} />

                {/* Protected authenticated user application (exact 5 primary tabs) */}
                <Route element={<AppShell />}>
                  <Route path="/app/onboarding" element={<OnboardingPage />} />
                  <Route path="/app/chats" element={<ChatsPage />} />
                  <Route path="/app/chats/:conversationId" element={<ChatsPage />} />
                  <Route path="/app/updates" element={<UpdatesPage />} />
                  <Route path="/app/updates/create" element={<UpdatesPage />} />
                  <Route path="/app/updates/:storyId" element={<UpdatesPage />} />
                  <Route path="/app/calls" element={<CallsPage />} />
                  <Route path="/app/calls/history" element={<CallsPage />} />
                  <Route path="/app/calls/:callId" element={<CallsPage />} />
                  <Route path="/app/groups" element={<CommunitiesPage defaultKind="group" />} />
                  <Route path="/app/groups/create" element={<CommunitiesPage defaultKind="group" />} />
                  <Route path="/app/groups/:communityId" element={<CommunitiesPage defaultKind="group" />} />
                  <Route path="/app/join/:inviteCode" element={<CommunitiesPage />} />
                  <Route path="/app/channels" element={<CommunitiesPage defaultKind="channel" />} />
                  <Route path="/app/channels/create" element={<CommunitiesPage defaultKind="channel" />} />
                  <Route path="/app/communities" element={<CommunitiesPage defaultKind="community" />} />
                  <Route path="/app/communities/create" element={<CommunitiesPage defaultKind="community" />} />
                  <Route path="/app/communities/:communityId" element={<CommunitiesPage />} />
                  <Route path="/app/communities/:communityId/members" element={<CommunitiesPage />} />
                  <Route path="/app/communities/:communityId/channels/:channelId" element={<CommunitiesPage />} />
                  <Route path="/app/profile" element={<ProfilePage />} />
                  <Route path="/app/profile/edit" element={<ProfilePage />} />
                  <Route path="/app/profile/:username" element={<ProfilePage />} />
                  <Route path="/app/share/link" element={<ShareLinkPage />} />
                  <Route path="/app/share/qr" element={<ShareQrPage />} />
                  <Route path="/app/search" element={<SearchPage />} />
                  <Route path="/app/notifications" element={<Navigate to="/app/chats" replace />} />
                  <Route path="/app/contacts" element={<ContactsPage />} />
                  <Route path="/app/contacts/find" element={<FindContactsPage />} />
                  <Route path="/app/blocked" element={<BlockedUsersPage />} />
                  <Route path="/app/linked-devices" element={<LinkedDevicesPage />} />
                  <Route path="/app/help" element={<HelpSupportPage />} />
                  <Route path="/app/feedback" element={<FeedbackPage />} />
                  <Route path="/app/settings/data-rights" element={<DataRightsPage />} />
                  <Route path="/app/settings/privacy/grievance" element={<GrievancePage />} />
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
                  <Route path="feedback" element={<AdminFeedbackPage />} />
                  <Route path="emails" element={<AdminEmailsPage />} />
                  <Route path="reports" element={<AdminReportsPage />} />
                  <Route path="privacy" element={<AdminPrivacyPage />} />
                  <Route path="communities" element={<AdminCommunitiesPage />} />
                  <Route path="verification" element={<AdminVerificationPage />} />
                  <Route path="pwa" element={<AdminPwaPage />} />
                  <Route path="database" element={<AdminDatabaseSyncPage />} />
                  <Route path="settings" element={<AdminSettingsPage />} />
                  <Route path="audit-logs" element={<AdminAuditLogsPage />} />
                </Route>

                {/* Real 404 Fallback */}
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
              <SessionLogoutModal />
              <OfflineBanner />
              <AppLockGate />
            </BrowserRouter>
            </AppLockProvider>
          </AuthProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
