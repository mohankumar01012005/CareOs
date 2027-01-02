import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';

// Layouts
import { AppLayout } from './components/layout/AppLayout';
import { AuthLayout } from './components/layout/AuthLayout';

// Route Guards
import { ProtectedRoute } from './routes/ProtectedRoute';
import { GuestRoute } from './routes/GuestRoute';
import { CircleRequiredRoute } from './routes/CircleRequiredRoute';

// Pages
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { SocialLoginPage } from './pages/auth/SocialLoginPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { AcceptInvitationPage } from './pages/auth/AcceptInvitationPage';
import { CreateCirclePage } from './pages/onboarding/CreateCirclePage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { TasksPage } from './pages/tasks/TasksPage';
import { MedicationsPage } from './pages/medications/MedicationsPage';
import { CareNotesPage } from './pages/notes/CareNotesPage';
import { DocumentsPage } from './pages/documents/DocumentsPage';
import { CareCirclePage } from './pages/circle/CareCirclePage';
import { HealthPage } from './pages/health/HealthPage';
import { NotificationsPage } from './pages/notifications/NotificationsPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { LegalPage } from './pages/legal/LegalPage';
import { EmergencyCardPage } from './pages/emergency/EmergencyCardPage';
import { NotFoundPage } from './pages/errors/NotFoundPage';
import { ForbiddenPage } from './pages/errors/ForbiddenPage';

export default function App() {
  return (
    <Routes>
      {/* Public, for everyone */}
      <Route path="/terms" element={<LegalPage tab="terms" />} />
      <Route path="/privacy" element={<LegalPage tab="privacy" />} />
      {/* The patient's emergency QR code */}
      <Route path="/e/:token" element={<EmergencyCardPage />} />

      {/* Guest / Auth Routes */}
      <Route element={<AuthLayout />}>
        <Route
          path="/login"
          element={
            <GuestRoute>
              <LoginPage />
            </GuestRoute>
          }
        />
        <Route
          path="/register"
          element={
            <GuestRoute>
              <RegisterPage />
            </GuestRoute>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <GuestRoute>
              <ForgotPasswordPage />
            </GuestRoute>
          }
        />
        <Route path="/google-login" element={<SocialLoginPage key="google" provider="google" />} />
        <Route path="/facebook-login" element={<SocialLoginPage key="facebook" provider="facebook" />} />
        <Route path="/invite" element={<AcceptInvitationPage />} />
        <Route path="/invite/:token" element={<AcceptInvitationPage />} />
      </Route>

      {/* Onboarding Wizard for new Care Circle */}
      <Route
        path="/onboarding/create-circle"
        element={
          <ProtectedRoute>
            <CreateCirclePage />
          </ProtectedRoute>
        }
      />

      {/* Authenticated Care Circle App Shell */}
      <Route
        element={
          <ProtectedRoute>
            <CircleRequiredRoute>
              <AppLayout />
            </CircleRequiredRoute>
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/medicines" element={<MedicationsPage />} />

        <Route path="/health" element={<HealthPage />} />
        <Route path="/notes" element={<CareNotesPage />} />
        <Route path="/documents" element={<DocumentsPage />} />
        <Route path="/circle" element={<CareCirclePage />} />

        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>

      {/* Error Routes */}
      <Route path="/forbidden" element={<ForbiddenPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
