import { Navigate, Route, Routes } from "react-router";
import { AppShell } from "./components/AppShell";
import { ForgotPasswordPage } from "./pages/ForgotPasswordPage";
import { RequireAuth } from "./components/RequireAuth";
import { HomePage } from "./pages/HomePage";
import { InvitePage } from "./pages/InvitePage";
import { LoginPage } from "./pages/LoginPage";
import { MembersPage } from "./pages/MembersPage";
import { NewOrgPage } from "./pages/NewOrgPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OrgLayout } from "./pages/OrgLayout";
import { OrgSettingsPage } from "./pages/OrgSettingsPage";
import { ProjectKeysPage } from "./pages/ProjectKeysPage";
import { ProjectLayout } from "./pages/ProjectLayout";
import { ProjectSettingsPage } from "./pages/ProjectSettingsPage";
import { TimelinesPage } from "./pages/TimelinesPage";
import { OverviewPage } from "./pages/analytics/OverviewPage";
import { PagesPage } from "./pages/analytics/PagesPage";
import { SourcesPage } from "./pages/analytics/SourcesPage";
import { AudiencePage } from "./pages/analytics/AudiencePage";
import { EventsPage } from "./pages/analytics/EventsPage";
import { SessionsPage } from "./pages/analytics/SessionsPage";
import { SessionPage } from "./pages/analytics/SessionPage";
import { ProjectHomeRedirect } from "./pages/ProjectLayout";
import { ProjectsPage } from "./pages/ProjectsPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { SignupPage } from "./pages/SignupPage";
import { TimelinePage } from "./pages/TimelinePage";
import { UserSettingsPage } from "./pages/UserSettingsPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/reset-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
      <Route path="/verify-email/:token" element={<VerifyEmailPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<HomePage />} />
          <Route path="orgs/new" element={<NewOrgPage />} />
          <Route path="settings" element={<UserSettingsPage />} />
          <Route path="orgs/:orgId" element={<OrgLayout />}>
            <Route index element={<Navigate to="projects" replace />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/:projectId" element={<ProjectLayout />}>
              <Route index element={<ProjectHomeRedirect />} />
              <Route path="analytics" element={<OverviewPage />} />
              <Route path="analytics/pages" element={<PagesPage />} />
              <Route path="analytics/sources" element={<SourcesPage />} />
              <Route path="analytics/audience" element={<AudiencePage />} />
              <Route path="analytics/events" element={<EventsPage />} />
              <Route path="analytics/sessions" element={<SessionsPage />} />
              <Route path="analytics/sessions/:sessionId" element={<SessionPage />} />
              <Route path="timelines" element={<TimelinesPage />} />
              <Route path="timelines/:sessionId" element={<TimelinePage />} />
              <Route path="keys" element={<ProjectKeysPage />} />
              <Route path="settings" element={<ProjectSettingsPage />} />
            </Route>
            <Route path="members" element={<MembersPage />} />
            <Route path="settings" element={<OrgSettingsPage />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
