import { LazyMotion } from 'motion/react'
import { Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from './context/AuthContext'
import { UpdatePrompt } from './components/pwa/UpdatePrompt'
import { ProtectedRoute } from './components/auth/ProtectedRoute'
import { ToastProvider } from './components/ui/toast'
import { RouteFallback } from './components/layout/RouteFallback'
import { MonthPeriodGateRoute } from './components/layout/MonthPeriodGate'
import { lazyNamed } from './lib/lazyNamed'

// Every page is its own chunk, loaded when its route opens; the student portal, the teacher portal and the staff
// area never download each other's code (scripts/check-bundle-budget.mjs keeps the student portal's entry small).
const Layout = lazyNamed(() => import('./components/layout/Layout'), 'Layout')
const DashboardPage = lazyNamed(() => import('./pages/DashboardPage'), 'DashboardPage')
const UploadPage = lazyNamed(() => import('./pages/UploadPage'), 'UploadPage')
const AttendancePage = lazyNamed(() => import('./pages/AttendancePage'), 'AttendancePage')
const ObservationsPage = lazyNamed(() => import('./pages/ObservationsPage'), 'ObservationsPage')
const PlanillaPage = lazyNamed(() => import('./pages/PlanillaPage'), 'PlanillaPage')
const TeachersPage = lazyNamed(() => import('./pages/TeachersPage'), 'TeachersPage')
const TeacherDetailPage = lazyNamed(() => import('./pages/TeacherDetailPage'), 'TeacherDetailPage')
const DesignationsPage = lazyNamed(() => import('./pages/DesignationsPage'), 'DesignationsPage')
const UsersPage = lazyNamed(() => import('./pages/UsersPage'), 'UsersPage')
const AdminRequestsPage = lazyNamed(() => import('./pages/AdminRequestsPage'), 'AdminRequestsPage')
const ReportsPage = lazyNamed(() => import('./pages/ReportsPage'), 'ReportsPage')
const ActivityLogPage = lazyNamed(() => import('./pages/ActivityLogPage'), 'ActivityLogPage')
const ContractsPage = lazyNamed(() => import('./pages/ContractsPage'), 'ContractsPage')
const BackupPage = lazyNamed(() => import('./pages/BackupPage'), 'BackupPage')
const SettingsPage = lazyNamed(() => import('./pages/SettingsPage'), 'SettingsPage')
const AttendanceAuditPage = lazyNamed(() => import('./pages/AttendanceAuditPage'), 'AttendanceAuditPage')
const PracticeAttendancePage = lazyNamed(() => import('./pages/PracticeAttendancePage'), 'PracticeAttendancePage')
const AcademicManagementPage = lazyNamed(() => import('./pages/AcademicManagementPage'), 'AcademicManagementPage')
const AcademicHistoryImportPage = lazyNamed(() => import('./pages/AcademicHistoryImportPage'), 'AcademicHistoryImportPage')
const CurriculumPage = lazyNamed(() => import('./pages/CurriculumPage'), 'CurriculumPage')
const StudentDetailPage = lazyNamed(() => import('./pages/StudentDetailPage'), 'StudentDetailPage')
const StudentsPage = lazyNamed(() => import('./pages/StudentsPage'), 'StudentsPage')
const ReenrollmentPage = lazyNamed(() => import('./pages/ReenrollmentPage'), 'ReenrollmentPage')
const IntensiveCoursesPage = lazyNamed(() => import('./pages/IntensiveCoursesPage'), 'IntensiveCoursesPage')
const PaymentsSetupPage = lazyNamed(() => import('./pages/PaymentsSetupPage'), 'PaymentsSetupPage')
const FinancialTicketsPage = lazyNamed(() => import('./pages/FinancialTicketsPage'), 'FinancialTicketsPage')
const GroupOpeningPage = lazyNamed(() => import('./pages/GroupOpeningPage'), 'GroupOpeningPage')
const MigrationDocumentsPage = lazyNamed(() => import('./pages/MigrationDocumentsPage'), 'MigrationDocumentsPage')
const StudentLanguageRoot = lazyNamed(() => import('./i18n/student/StudentLanguageProvider'), 'StudentLanguageRoot')
const StudentChangePasswordPage = lazyNamed(() => import('./pages/student/StudentChangePasswordPage'), 'StudentChangePasswordPage')
const StudentHistoryPage = lazyNamed(() => import('./pages/student/StudentHistoryPage'), 'StudentHistoryPage')
const StudentHomePage = lazyNamed(() => import('./pages/student/StudentHomePage'), 'StudentHomePage')
const StudentNotificationsPage = lazyNamed(() => import('./pages/student/StudentNotificationsPage'), 'StudentNotificationsPage')
const StudentHelpPage = lazyNamed(() => import('./pages/student/StudentHelpPage'), 'StudentHelpPage')
const SupportPage = lazyNamed(() => import('./pages/SupportPage'), 'SupportPage')
const SupportSettingsPage = lazyNamed(() => import('./pages/SupportSettingsPage'), 'SupportSettingsPage')
const StudentLoginPage = lazyNamed(() => import('./pages/student/StudentLoginPage'), 'StudentLoginPage')
const StudentNotFoundPage = lazyNamed(() => import('./pages/student/StudentNotFoundPage'), 'StudentNotFoundPage')
const StudentPortalLayout = lazyNamed(() => import('./pages/student/StudentPortalLayout'), 'StudentPortalLayout')
const StudentExamsPage = lazyNamed(() => import('./pages/student/StudentExamsPage'), 'StudentExamsPage')
const StudentIntensivePage = lazyNamed(() => import('./pages/student/StudentIntensivePage'), 'StudentIntensivePage')
const StudentSchedulePage = lazyNamed(() => import('./pages/student/StudentSchedulePage'), 'StudentSchedulePage')
const StudentReenrollmentPage = lazyNamed(() => import('./pages/student/StudentReenrollmentPage'), 'StudentReenrollmentPage')
const ReceiptVerificationPage = lazyNamed(() => import('./pages/public/ReceiptVerificationPage'), 'ReceiptVerificationPage')
const SchedulePlannerPage = lazyNamed(() => import('./pages/SchedulePlannerPage'), 'SchedulePlannerPage')
const AdminChatPage = lazyNamed(() => import('./pages/AdminChatPage'), 'AdminChatPage')
const ClassroomReservationsAdminPage = lazyNamed(() => import('./pages/ClassroomReservationsAdminPage'), 'ClassroomReservationsAdminPage')
const LoginPage = lazyNamed(() => import('./pages/LoginPage'), 'LoginPage')
const ForceChangePasswordPage = lazyNamed(() => import('./pages/ForceChangePasswordPage'), 'ForceChangePasswordPage')
const ExamsHandoffPage = lazyNamed(() => import('./pages/ExamsHandoffPage'), 'ExamsHandoffPage')
const DocenteHomePage = lazyNamed(() => import('./pages/DocenteHomePage'), 'DocenteHomePage')
const BillingPage = lazyNamed(() => import('./pages/BillingPage'), 'BillingPage')
const MyAttendancePage = lazyNamed(() => import('./pages/MyAttendancePage'), 'MyAttendancePage')
const DocenteExamsPage = lazyNamed(() => import('./pages/DocenteExamsPage'), 'DocenteExamsPage')
const BillingHistoryPage = lazyNamed(() => import('./pages/BillingHistoryPage'), 'BillingHistoryPage')
const MyRequestsPage = lazyNamed(() => import('./pages/MyRequestsPage'), 'MyRequestsPage')
const MyProfilePage = lazyNamed(() => import('./pages/MyProfilePage'), 'MyProfilePage')
const NotificationsPage = lazyNamed(() => import('./pages/NotificationsPage'), 'NotificationsPage')
const SchedulePage = lazyNamed(() => import('./pages/SchedulePage'), 'SchedulePage')
const RetentionLetterPage = lazyNamed(() => import('./pages/RetentionLetterPage'), 'RetentionLetterPage')
const PortalChatPage = lazyNamed(() => import('./pages/PortalChatPage'), 'PortalChatPage')
const ClassroomReservationPage = lazyNamed(() => import('./pages/ClassroomReservationPage'), 'ClassroomReservationPage')

// Animated components use `m`: their features (layout, gestures, springs) are fetched after the first paint, so no
// route needs them to start (see lib/motionFeatures).
const loadMotionFeatures = () => import('./lib/motionFeatures').then((module) => module.default)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30000,
      retry: 1,
    },
  },
})

function AppRoutes() {
  return (
    <AuthProvider>
      <ToastProvider>
        <UpdatePrompt />
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            {/* Public */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/change-password" element={<ForceChangePasswordPage />} />
            {/* Student portal: its own session (student_token), never the staff one. */}
            <Route element={<StudentLanguageRoot />}>
              {/* Public: what the QR of a completed receipt opens. No session of any kind, outside the student guard. */}
              <Route path="/verificar/rematricula/:token" element={<ReceiptVerificationPage />} />
              <Route path="/estudiante/login" element={<StudentLoginPage />} />
              <Route path="/estudiante/cambiar-clave" element={<StudentChangePasswordPage />} />
              <Route path="/estudiante" element={<StudentPortalLayout />}>
                <Route path="/estudiante" element={<StudentHomePage />} />
                <Route path="/estudiante/historial" element={<StudentHistoryPage />} />
                <Route path="/estudiante/rematricula" element={<StudentReenrollmentPage />} />
                <Route path="/estudiante/horario" element={<StudentSchedulePage />} />
                <Route path="/estudiante/intensivos" element={<StudentIntensivePage />} />
                <Route path="/estudiante/examenes" element={<StudentExamsPage />} />
                <Route path="/estudiante/notificaciones" element={<StudentNotificationsPage />} />
                <Route path="/estudiante/ayuda" element={<StudentHelpPage />} />
                <Route path="/estudiante/*" element={<StudentNotFoundPage />} />
              </Route>
            </Route>
  
            {/* Exam system handoff: any staff role; without a session the login returns here. */}
            <Route
              path="/examenes"
              element={
                <ProtectedRoute returnTo="/examenes">
                  <ExamsHandoffPage />
                </ProtectedRoute>
              }
            />
  
            {/* Admin routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute requiredRole="admin">
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardPage />} />
              {/* The monthly close: all of these screens start from the same month (see MonthPeriodGate). */}
              <Route element={<MonthPeriodGateRoute />}>
                <Route path="upload" element={<UploadPage />} />
                <Route path="attendance" element={<AttendancePage />} />
                <Route path="attendance-audit" element={<AttendanceAuditPage />} />
                <Route path="observations" element={<ObservationsPage />} />
                <Route path="planilla" element={<PlanillaPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="practice-attendance" element={<PracticeAttendancePage />} />
              </Route>
              <Route path="teachers" element={<TeachersPage />} />
              <Route path="teachers/:ci" element={<TeacherDetailPage />} />
              <Route path="designations" element={<DesignationsPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="requests" element={<AdminRequestsPage />} />
              <Route path="contracts" element={<ContractsPage />} />
              <Route path="activity" element={<ActivityLogPage />} />
              <Route path="backup" element={<BackupPage />} />
              <Route path="practice-planilla" element={<Navigate to="/planilla?tab=practicas" replace />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="academic-management" element={<AcademicManagementPage />} />
              <Route path="schedule-planner" element={<SchedulePlannerPage />} />
              <Route path="classroom-reservations" element={<ClassroomReservationsAdminPage />} />
              <Route path="students" element={<StudentsPage />} />
              <Route path="students/:id" element={<StudentDetailPage />} />
              <Route path="reenrollment" element={<ReenrollmentPage />} />
              <Route path="intensive-courses" element={<IntensiveCoursesPage />} />
              <Route path="payments" element={<PaymentsSetupPage />} />
              <Route path="financial-tickets" element={<FinancialTicketsPage />} />
              <Route path="group-opening" element={<GroupOpeningPage />} />
              <Route path="migration-documents" element={<MigrationDocumentsPage />} />
              <Route path="curriculum" element={<CurriculumPage />} />
              <Route path="academic-history-import" element={<AcademicHistoryImportPage />} />
              <Route path="chat" element={<AdminChatPage />} />
              <Route path="support" element={<SupportPage />} />
              <Route path="support/settings" element={<SupportSettingsPage />} />
            </Route>
  
            {/* Docente routes */}
            <Route
              path="/portal"
              element={
                <ProtectedRoute requiredRole="docente">
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DocenteHomePage />} />
              <Route path="planilla" element={<BillingPage />} />
              <Route path="asistencia" element={<MyAttendancePage />} />
              <Route path="examenes" element={<DocenteExamsPage />} />
              <Route path="history" element={<BillingHistoryPage />} />
              <Route path="requests" element={<MyRequestsPage />} />
              <Route path="profile" element={<MyProfilePage />} />
              <Route path="notifications" element={<NotificationsPage />} />
              <Route path="schedule" element={<SchedulePage />} />
              <Route path="classroom-reservations" element={<ClassroomReservationPage />} />
              <Route path="retention-letter" element={<RetentionLetterPage />} />
              <Route path="chat" element={<PortalChatPage />} />
            </Route>
          </Routes>
        </Suspense>
      </ToastProvider>
    </AuthProvider>
  )
}

export default function App() {
  return (
    <LazyMotion features={loadMotionFeatures}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </QueryClientProvider>
    </LazyMotion>
  )
}
