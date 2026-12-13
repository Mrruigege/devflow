import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { getToken, isAdmin } from './api/client';
import { ToastProvider } from './components/ToastProvider';
import { MainLayout } from './layouts/MainLayout';
import { LoginPage } from './pages/LoginPage';
import { FeishuCallbackPage } from './pages/FeishuCallbackPage';
import { DashboardPage } from './pages/DashboardPage';
import { InboxPage } from './pages/InboxPage';
import { AutopilotsPage } from './pages/AutopilotsPage';
import { RuntimeMonitorPage } from './pages/RuntimeMonitorPage';
import { RequirementsPage } from './pages/RequirementsPage';
import { BotsPage } from './pages/BotsPage';
import { McpCenterPage } from './pages/McpCenterPage';
import { McpDetailPage } from './pages/McpDetailPage';
import { McpGuidePage } from './pages/McpGuidePage';
import { SkillsCenterPage } from './pages/SkillsCenterPage';
import { SkillDetailPage } from './pages/SkillDetailPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { PipelinesPage } from './pages/PipelinesPage';
import { GlobalSettingsPage } from './pages/GlobalSettingsPage';
import { UsersPage } from './pages/UsersPage';
import { ProfilePage } from './pages/ProfilePage';
import { ChatPage } from './pages/ChatPage';

function RequireAuth({ children }: { children: React.ReactNode }) {
  if (!getToken()) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  if (!isAdmin()) {
    return <Navigate to="/projects" replace />;
  }
  return <>{children}</>;
}

function HomeRoute() {
  return <DashboardPage />;
}

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/auth/feishu/callback" element={<FeishuCallbackPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <MainLayout />
              </RequireAuth>
            }
          >
            <Route index element={<HomeRoute />} />
            <Route path="inbox" element={<InboxPage />} />
            <Route path="autopilots" element={<AutopilotsPage />} />
            <Route path="analytics" element={<Navigate to="/?tab=delivery" replace />} />
            <Route path="requirements" element={<Navigate to="/projects" replace />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="projects/:projectId" element={<RequirementsPage />} />
            <Route path="projects/:projectId/runs/:runCode" element={<RequirementsPage />} />
            <Route path="pipelines" element={<PipelinesPage />} />
            <Route path="pipelines/:pipelineId" element={<PipelinesPage />} />
            <Route path="chat" element={<ChatPage />} />
            <Route path="mcps" element={<McpCenterPage />} />
            <Route path="mcps/guide" element={<McpGuidePage />} />
            <Route path="mcps/:id" element={<McpDetailPage />} />
            <Route path="skills" element={<SkillsCenterPage />} />
            <Route path="skills/:id" element={<SkillDetailPage />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="bots" element={<RequireAdmin><BotsPage /></RequireAdmin>} />
            <Route path="admin/runtime" element={<RequireAdmin><RuntimeMonitorPage /></RequireAdmin>} />
            <Route path="admin/settings" element={<RequireAdmin><GlobalSettingsPage /></RequireAdmin>} />
            <Route path="admin/users" element={<RequireAdmin><UsersPage /></RequireAdmin>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}
