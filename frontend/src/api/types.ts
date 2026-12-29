import type { TeacherType } from '@/domain/teacherTypes'

// ─── Auth & Users ────────────────────────────────────────────────────────────
export interface AuthUser {
  id: number
  ci: string
  full_name: string
  email: string | null
  role: 'admin' | 'docente'
  teacher_ci: string | null
  is_active: boolean
  last_login: string | null
  must_change_password?: boolean
  avatar_url?: string | null
}

export interface UserListSummary {
  total: number
  admins: number
  docentes: number
  active: number
}

export interface PaginatedUsersResponse extends PaginatedResponse<AuthUser> {
  summary: UserListSummary
}

export interface LoginResponse {
  access_token: string
  token_type: string
  user: AuthUser
  must_change_password?: boolean
}

export interface UserCreate {
  ci: string
  full_name: string
  email?: string
  password: string
  role: string
  teacher_ci?: string
}

export interface UserUpdate {
  full_name?: string
  email?: string
  is_active?: boolean
  role?: string
}

// ─── Billing (Portal Docente) ─────────────────────────────────────────────────
export interface BillingDesignation {
  subject: string
  group: string
  semester: string
  hours: number
  gross_payment: number
  retention_rate: number
  retention_amount: number
  admin_adjustment: number
  net_payment: number
  payment: number  // Compatibility alias for net_payment; do not use for new calculations.
  has_admin_override: boolean
  source_kind?: 'legacy' | 'published'
  source_id?: number | null
  source_key?: string | null
  designation_id?: number | null
  publication_id?: number | null
  published_block_id?: number | null
  published_schedule_assignment_id?: number | null
  activity_kind?: 'theory' | 'practice'
  effective_from?: string | null
  effective_to?: string | null
  period_note?: string | null
}

export interface BillingInfo {
  month: number
  year: number
  month_name: string
  planilla_type?: string  // "regular" | "practice" — default "regular"
  published_at?: string | null
  start_date?: string | null
  end_date?: string | null
  excluded_days?: { date: string; reason: string | null }[]
  total_hours: number
  rate_per_hour: number
  gross_payment: number
  retention_rate: number
  retention_amount: number
  admin_adjustment: number
  net_payment: number
  has_admin_override: boolean
  has_retention?: boolean
  designations: BillingDesignation[]
}

export interface BillingUnavailableInfo {
  month: number
  year: number
  month_name: string
  planilla_type: 'regular' | 'practice'
  published_at?: string | null
  data_status: 'published_unavailable'
  unavailable_reason: string
  total_hours: null
  gross_payment: null
  net_payment: null
}

export interface BillingHistoryInfo {
  month: number
  year: number
  month_name: string
  planilla_type?: string
  published_at?: string | null
  start_date?: string | null
  end_date?: string | null
  excluded_days?: { date: string; reason: string | null }[]
  data_status: 'available' | 'legacy_unavailable'
  unavailable_reason: string | null
  total_hours: number | null
  rate_per_hour: number | null
  gross_payment: number | null
  retention_rate: number | null
  retention_amount: number | null
  admin_adjustment: number | null
  net_payment: number | null
  has_admin_override: boolean
  has_retention?: boolean
  designations: BillingDesignation[]
}

export interface CombinedBillingInfo {
  regular: BillingInfo | BillingUnavailableInfo | null
  practice: BillingInfo | BillingUnavailableInfo | null
}

// ─── Detail Requests ──────────────────────────────────────────────────────────
export interface DetailRequestCreate {
  month: number
  year: number
  request_type: string
  message?: string
}

export type DetailRequestStatus = 'pending' | 'approved' | 'rejected'
export type DetailRequestType = 'biometric_detail' | 'hours_summary' | 'schedule_detail'

export interface DetailRequestInfo {
  id: number
  teacher_ci: string
  teacher_name?: string
  month: number
  year: number
  request_type: DetailRequestType
  message?: string
  status: DetailRequestStatus
  admin_response?: string
  resolution_snapshot?: DetailRequestResolutionSnapshot | null
  responded_at?: string
  created_at: string
}

export interface ScheduleResolutionSnapshot {
  kind: 'schedule_detail'
  academic_period: string
  effective_date?: string | null
  designations: Array<{
    subject: string
    semester: string
    group_code: string
    weekly_hours: number | null
    monthly_hours: number | null
    source_kind?: 'legacy' | 'published'
    source_id?: number | null
    source_key?: string | null
    designation_id?: number | null
    publication_id?: number | null
    published_block_id?: number | null
    published_assignment_id?: number | null
    activity_kind?: 'theory' | 'practice'
    effective_from?: string | null
    effective_to?: string | null
    schedule: Array<{
      dia: string
      hora_inicio: string
      hora_fin: string
      horas_academicas: number
    }>
  }>
}

export interface HoursSummaryResolutionSnapshot {
  kind: 'hours_summary'
  month: number
  year: number
  total_records: number
  total_academic_hours: number
  status_counts: Record<string, number>
}

export interface BiometricResolutionSnapshot {
  kind: 'biometric_detail'
  month: number
  year: number
  records: Array<{
    date: string
    entry_time: string | null
    exit_time: string | null
    worked_minutes: number | null
    shift: string | null
  }>
}

export type DetailRequestResolutionSnapshot =
  | ScheduleResolutionSnapshot
  | HoursSummaryResolutionSnapshot
  | BiometricResolutionSnapshot

export interface DetailRequestAction {
  status: 'approved' | 'rejected'
  admin_response?: string
}

// ─── Existing types ───────────────────────────────────────────────────────────
export interface ScheduleSlot {
  day?: string
  dia?: string
  start_time?: string
  end_time?: string
  hora_inicio?: string
  hora_fin?: string
  hours_academicas?: number
  horas_academicas?: number
  [key: string]: unknown
}

export interface Designation {
  id: number
  teacher_ci: string
  subject: string
  semester: string
  group_code: string
  schedule_json: ScheduleSlot[]
  semester_hours: number | null
  monthly_hours: number | null
  weekly_hours: number | null
  weekly_hours_calculated: number | null
  schedule_raw: string | null
  contract_start_date: string | null
  contract_end_date: string | null
  created_at: string
}

export interface TeacherWorkload {
  source_kind: 'legacy' | 'published'
  source_id: number
  source_key: string
  designation_id: number | null
  publication_id: number | null
  published_block_id: number | null
  published_assignment_id: number | null
  activity_kind: 'theory' | 'practice'
  subject: string
  semester: string
  group_code: string
  schedule_json: ScheduleSlot[]
  monthly_hours: number | null
  weekly_hours: number
  effective_from: string | null
  effective_to: string | null
}

export interface Teacher {
  ci: string
  full_name: string
  email: string | null
  phone: string | null
  gender: string | null
  external_permanent: TeacherType | null
  academic_level: string | null
  profession: string | null
  specialty: string | null
  bank: string | null
  account_number: string | null
  nit: string | null
  sap_code: string | null
  invoice_retention: string | null
  created_at: string
  updated_at: string | null
  avatar_url: string | null
  /** False while the teacher is «de baja»: hidden from the default list, no new designations or contracts. */
  is_active?: boolean
}

export interface TeacherPhotoPayload {
  ci: string
  file: File
}

// ─── Academic management ─────────────────────────────────────────────────────
export interface AcademicCatalogBase {
  id: number
  active: boolean
  created_at: string
  updated_at: string
}

export interface AcademicProgram extends AcademicCatalogBase {
  code: string
  name: string
}

export type SubjectCategory = 'troncal' | 'complementaria'

export interface AcademicSubject extends AcademicCatalogBase {
  code: string
  name: string
  description: string | null
  /** Intensive courses limit what a student takes by this category; null until an administrator classifies it. */
  category: SubjectCategory | null
}

export interface SubjectOffering extends AcademicCatalogBase {
  subject_id: number
  program_id: number
  academic_period: string
  semester: number
  theory_hours: number
  practice_hours: number
  subject: AcademicSubject
  program: AcademicProgram
}

export interface AcademicGroup extends AcademicCatalogBase {
  program_id: number
  academic_period: string
  semester: number
  shift: string
  code: string
  expected_size: number | null
  program: AcademicProgram
}

export type ClassroomType = 'classroom' | 'laboratory' | 'virtual' | 'other'

export interface Classroom extends AcademicCatalogBase {
  code: string
  name: string
  campus: string
  capacity: number | null
  classroom_type: ClassroomType
  resources: string[]
}

export type AcademicWeekday =
  | 'monday' | 'tuesday' | 'wednesday' | 'thursday'
  | 'friday' | 'saturday' | 'sunday'

export interface TeacherAvailability extends AcademicCatalogBase {
  teacher_ci: string
  teacher_name: string | null
  academic_period: string
  weekday: AcademicWeekday
  start_time: string
  end_time: string
}

export type ScheduleWeekday = Exclude<AcademicWeekday, 'sunday'>
export type ScheduleActivityType = 'theory' | 'practice'

export interface AcademicScheduleDraft {
  id: number
  program_id: number
  academic_period: string
  name: string
  status: 'draft' | 'archived' | 'published'
  created_at: string
  updated_at: string
  program: AcademicProgram
}

export interface AcademicScheduleBlock {
  id: number
  draft_id: number
  offering_id: number
  group_id: number
  classroom_id: number
  activity_type: ScheduleActivityType
  weekday: ScheduleWeekday
  start_time: string
  end_time: string
  academic_hours: number | null
  paid_hours: number
  created_at: string
  updated_at: string
  offering: SubjectOffering
  group: AcademicGroup
  classroom: Classroom
}

export interface AcademicScheduleAssignment {
  id: number
  block_id: number
  teacher_ci: string
  teacher_name: string
  effective_from: string
  effective_to: string | null
  created_at: string
  updated_at: string
}

export interface ScheduleBulkProblem {
  code: string
  message: string
}

export interface BulkReplaceRequest {
  effective_from: string
  to_teacher_ci: string
  block_ids: number[]
  dry_run: boolean
}

export interface BulkReplaceItem {
  block_id: number
  ok: boolean
  problems: ScheduleBulkProblem[]
  replaced_assignment_id: number | null
  created_assignment_id: number | null
}

export interface BulkReplaceLoad {
  teacher_ci: string
  hours_before: number
  hours_after: number
  threshold: number
}

/** Also the body of the 409 (under `detail`) when an apply has a block that is not ok. */
export interface BulkReplaceResult {
  items: BulkReplaceItem[]
  load: BulkReplaceLoad
}

export interface BulkRevertRequest {
  created_assignment_ids: number[]
}

export interface BulkRevertResult {
  deleted_assignment_ids: number[]
  restored_assignment_ids: number[]
}

export type ScheduleBlockPayload = Record<string, unknown>

export interface BatchBlocksRequest {
  creates: Array<{ payload: ScheduleBlockPayload; teacher_ci?: string; effective_from?: string }>
  updates: Array<{ id: number; payload: ScheduleBlockPayload }>
  deletes: number[]
  /** Assignments to delete first, in the same transaction (used to undo copies made with a teacher). */
  delete_assignment_ids?: number[]
  /** Day that decides which assignments are "current or future" when a block with teachers is edited. */
  reference_date?: string
  dry_run: boolean
}

export interface BatchBlockItem {
  kind: 'create' | 'update' | 'delete' | 'delete_assignment'
  index: number
  block_id: number | null
  /** For `create` items made with a teacher: the assignment created with the block. */
  assignment_id?: number | null
  ok: boolean
  message: string | null
}

/** Also the body of the 409 (under `detail`) when any item is not ok. */
export interface BatchBlocksResult {
  items: BatchBlockItem[]
  blocks: AcademicScheduleBlock[]
}

export interface CompatibleScheduleTeacher {
  ci: string
  full_name: string
  /** Only when the list also offers teachers without availability: covers this block, has some elsewhere, or none loaded. */
  availability?: 'covers' | 'outside' | 'none'
}

/** Why active teachers are not compatible with the block (only when asked with `explain`). */
export interface CompatibleTeacherDiagnostics {
  without_availability: number
  outside_availability: number
  with_conflicts: number
}

export interface CompatibleScheduleTeachersPage {
  items: CompatibleScheduleTeacher[]
  total: number
  page: number
  per_page: number
  diagnostics?: CompatibleTeacherDiagnostics
}

export interface ScheduleWorkloadItem {
  teacher_ci: string
  teacher_name: string
  theory_minutes_week: number
  practice_minutes_week: number
  total_minutes_week: number
}

export interface ScheduleWorkloadResponse {
  draft_id: number
  reference_date: string
  items: ScheduleWorkloadItem[]
}

export interface SchedulePublicationBlocker {
  category: string
  count: number
  message: string
}

export interface SchedulePublicationDiff {
  added_blocks: number
  removed_blocks: number
  changed_blocks: number
  teacher_replacements: number
  workload_changes: ScheduleWorkloadItem[]
}

export interface SchedulePublicationPreview {
  draft_id: number
  program_id: number
  academic_period: string
  effective_from: string
  sequence: number
  digest: string
  can_publish: boolean
  block_count: number
  assignment_count: number
  blockers: SchedulePublicationBlocker[]
  warnings: string[]
  diff: SchedulePublicationDiff
}

export interface DesignationBootstrapSourceSummary {
  official_sha256: string
  official_sheet_count: number
  salary_sha256: string
  salary_sheet_count: number
  alias_sha256: string | null
  alias_present: boolean
}

export interface DesignationBootstrapTheorySummary {
  row_count: number
  parsed_row_count: number
  skipped_row_count: number
  error_row_count: number
  block_count: number
  assignment_count: number
  duplicate_count: number
  error_count: number
}

export interface DesignationBootstrapPracticeSummary {
  official_row_count: number
  official_parsed_row_count: number
  official_skipped_row_count: number
  official_error_row_count: number
  salary_row_count: number
  salary_parsed_row_count: number
  salary_skipped_row_count: number
  salary_error_row_count: number
  join_covered_count: number
  join_missing_count: number
  join_ambiguous_count: number
  join_missing_ci_count: number
  join_conflicting_ci_count: number
  orphan_salary_count: number
  unresolved_teacher_alias_count: number
  unresolved_subject_alias_count: number
  salary_payment_occurrence_count: number
  salary_payment_hours_total: number
  salary_hours_noncomparable_count: number
}

export interface DesignationBootstrapResolutionSummary {
  teacher_resolved_count: number
  teacher_missing_count: number
  teacher_ambiguous_count: number
  subject_resolved_count: number
  offering_resolved_count: number
  group_resolved_count: number
  classroom_resolved_count: number
}

export interface DesignationBootstrapPlannedSummary {
  theory_block_count: number
  practice_block_count: number
  theory_assignment_count: number
  practice_assignment_count: number
}

export interface DesignationBootstrapIssue {
  code: string
  count: number
}

export interface DesignationBootstrapPreview {
  policy_version: string
  academic_period: string
  effective_date: string
  sources: DesignationBootstrapSourceSummary
  theory: DesignationBootstrapTheorySummary
  practice: DesignationBootstrapPracticeSummary
  resolution: DesignationBootstrapResolutionSummary
  planned: DesignationBootstrapPlannedSummary
  warnings: DesignationBootstrapIssue[]
  blockers: DesignationBootstrapIssue[]
  can_apply: boolean
  database_state_fingerprint: string
  preview_digest: string
}

export interface DesignationBootstrapApplyResult {
  status: 'applied' | 'replayed'
  replayed: boolean
  draft_id: number
  theory_block_count: number
  practice_block_count: number
  theory_assignment_count: number
  practice_assignment_count: number
  preview_digest: string
}

export interface DesignationBootstrapTeacherCandidate {
  candidate_token: string
  salary_teacher_display: string
  salary_teacher_key: string
  masked_ci: string
}

export interface DesignationBootstrapTeacherResolution {
  official_teacher_display: string
  official_teacher_key: string
  candidates: DesignationBootstrapTeacherCandidate[]
}

export interface DesignationBootstrapSubjectCandidate {
  official_subject_display: string
  official_subject_key: string
}

export interface DesignationBootstrapSubjectResolution {
  salary_subject_display: string
  salary_subject_key: string
  semester: number
  candidates: DesignationBootstrapSubjectCandidate[]
}

export interface DesignationBootstrapResolutionContext {
  resolution_token: string
  expires_in_seconds: number
  teacher_resolutions: DesignationBootstrapTeacherResolution[]
  subject_resolutions: DesignationBootstrapSubjectResolution[]
}

export interface DesignationBootstrapAliasSelections {
  teacher_selections: Array<{
    official_teacher_key: string
    candidate_token: string
  }>
  subject_selections: Array<{
    salary_subject_key: string
    semester: number
    official_subject_key: string
  }>
}

export interface PublishedScheduleAssignment {
  id: number
  source_assignment_id: number
  teacher_ci: string
  teacher_name: string
  effective_from: string
  effective_to: string | null
}

export interface PublishedScheduleBlock {
  id: number
  source_block_id: number
  source_offering_id: number
  source_subject_id: number
  source_group_id: number
  source_classroom_id: number
  subject_code: string
  subject_name: string
  group_code: string
  semester: number
  classroom_code: string
  classroom_name: string
  activity_type: ScheduleActivityType
  weekday: ScheduleWeekday
  start_time: string
  end_time: string
  notes: string | null
  assignments: PublishedScheduleAssignment[]
}

export interface AcademicSchedulePublication {
  id: number
  program_id: number
  academic_period: string
  effective_from: string
  sequence: number
  content_digest: string
  source_draft_id: number
  created_by: number | null
  created_at: string
  blocks: PublishedScheduleBlock[]
}

export interface PortalPhotoPayload {
  file: File
}

export interface TeacherProfileFieldCoverage {
  creates: number
  fills: number
  noops: number
  conflicts: number
  missing: number
}

export interface TeacherProfileImportPreview {
  digest: string
  parsed_format: string
  academic_period: string
  scope: string
  policy: 'fill_empty_only'
  total_rows: number
  rows_with_fills: number
  can_apply: boolean
  identity: {
    matched: number
    missing: number
    duplicates: number
    conflicts: number
  }
  fields: Record<string, TeacherProfileFieldCoverage>
  warnings: string[]
  errors: string[]
}

export interface TeacherProfileImportResult extends TeacherProfileImportPreview {
  applied: boolean
}

export interface TeacherAttendanceSummary {
  total_records: number
  attended: number
  late: number
  absent: number
  no_exit: number
  total_academic_hours: number
}

export interface TeacherWithDesignations extends Teacher {
  designations: Designation[]
}

export interface TeacherDetail extends Teacher {
  designations: TeacherWorkload[]
  attendance_summary: TeacherAttendanceSummary
  /** Designations of the active period that already ended, which the current workload leaves out (admin only). */
  designation_summary?: { academic_period: string; finalized: number } | null
  contracts_summary?: { count: number; latest_period: string | null } | null
}

/** A month the teacher was paid, read from the published billing snapshot. */
export interface TeacherRecentPayment {
  month: number
  year: number
  planilla_type: 'regular' | 'practice'
  published_at: string | null
  total_hours: number
  gross_payment: number
  net_payment: number
}

export interface BiometricUpload {
  id: number
  filename: string
  upload_date: string
  month: number
  year: number
  total_records: number
  total_teachers: number
  status: string
}

export interface BiometricRecord {
  id: number
  upload_id: number
  teacher_ci: string
  teacher_name: string | null
  date: string
  entry_time: string | null
  exit_time: string | null
  worked_minutes: number | null
  shift: string | null
  created_at: string
}

export interface BiometricUploadResult {
  upload_id: number
  filename: string
  teachers_found: number
  records_count: number
  warnings: string[]
}

export interface AttendanceRecord {
  id: number
  teacher_ci: string
  source_kind: 'legacy' | 'published'
  source_key: string
  designation_id: number | null
  published_schedule_assignment_id: number | null
  date: string
  scheduled_start: string
  scheduled_end: string
  actual_entry: string | null
  actual_exit: string | null
  status: string
  academic_hours: number
  late_minutes: number
  observation: string | null
  biometric_record_id: number | null
  month: number
  year: number
  created_at: string
}

export interface AttendanceWithDetails extends AttendanceRecord {
  teacher_name: string | null
  subject: string | null
  group_code: string | null
  semester: string | null
  activity_type: string | null
}

export interface AttendanceSummary {
  total_teachers: number
  total_slots: number
  attended: number
  late: number
  absent: number
  no_exit: number
  attendance_rate: number
  total_academic_hours: number
  observations: Observation[]
}

export interface AttendanceProcessResponse {
  total_records: number
  attended: number
  late: number
  absent: number
  no_exit: number
  attendance_rate: number
  observations_count: number
  warnings: string[]
}

export interface Observation {
  id: number
  teacher_ci: string
  teacher_name: string | null
  source_kind: 'legacy' | 'published'
  source_key: string
  designation_id: number | null
  published_schedule_assignment_id: number | null
  subject: string | null
  group_code: string | null
  semester: string | null
  activity_type: string | null
  date: string
  scheduled_start: string
  scheduled_end: string
  status: string
  late_minutes: number
  observation: string | null
}

export interface PlanillaOutput {
  id: number
  month: number
  year: number
  generated_at: string
  file_path: string | null
  total_teachers: number
  total_hours: number
  total_payment: string | null
  data_status: PlanillaDataStatus
  status: string
  start_date: string | null
  end_date: string | null
  discount_mode: 'attendance' | 'full'
  excluded_days_json?: ExcludedDay[] | null
}

export type PlanillaDataStatus = 'available' | 'legacy_unavailable'

export interface PlanillaGenerateResponse {
  planilla_id: number
  month: number
  year: number
  file_path: string | null
  total_teachers: number
  total_hours: number
  total_payment: string
  warnings: string[]
  discount_mode: 'attendance' | 'full'
}

export interface DashboardSummary {
  recent_uploads: BiometricUpload[]
  latest_attendance_summary: AttendanceSummary | null
  billing_period_month?: number | null
  billing_period_year?: number | null
  teacher_count: number
  designation_count: number
  // Chart data
  attendance_distribution: { name: string; value: number; color: string }[]
  top_earners: { name: string; hours: number; payment: number }[]
  group_distribution: { group: string; count: number }[]
  semester_distribution: { semester: string; count: number }[]
  total_monthly_payment: number
  /** Theory (regular) and practice parts of total_monthly_payment. */
  total_regular_payment?: number
  total_practice_payment?: number
  pending_requests: number
}

export interface DesignationImportCounts {
  creates: number
  updates: number
  noops: number
  conflicts: number
}

export interface DesignationImportPreview {
  digest: string
  parsed_format: string
  academic_period: string
  total_rows: number
  can_apply: boolean
  teachers: DesignationImportCounts
  designations: DesignationImportCounts
  users: DesignationImportCounts
  warnings: string[]
  errors: string[]
  changes?: DesignationImportChange[]
}

export interface DesignationImportChange {
  row: number
  action: 'create' | 'update' | 'noop'
  teacher_ci: string | null
  teacher_name: string
  subject: string
  semester: string
  group_code: string
  fields: string[]
}

export interface DesignationActionState {
  allowed: boolean
  reason: string | null
}

export interface DesignationAdminItem {
  id: number
  teacher_ci: string
  teacher_name: string
  subject: string
  semester: string
  group_code: string
  academic_period: string
  designation_type: string
  schedule_json: ScheduleSlot[]
  semester_hours: number | null
  monthly_hours: number | null
  weekly_hours: number | null
  weekly_hours_calculated: number | null
  schedule_raw: string | null
  contract_start_date: string | null
  contract_end_date: string | null
  created_at: string
  status: 'active' | 'finalized'
  has_contract: boolean
  attendance_count: number
  actions: {
    edit: DesignationActionState
    edit_dates: DesignationActionState
    finalize: DesignationActionState
    delete: DesignationActionState
  }
}

export interface DesignationAdminList {
  academic_period: string
  periods: string[]
  items: DesignationAdminItem[]
}

/** Counters of the whole filter (every status), so a page of the list keeps the full figures. */
export interface DesignationAdminSummary {
  total: number
  active: number
  finalized: number
  monthly_hours: number
  with_contract: number
  subjects: string[]
}

/** The list answers with a page and its summary only when asked for `page`; older answers carry just the items. */
export interface DesignationAdminListPage extends DesignationAdminList {
  total?: number
  page?: number
  per_page?: number
  summary?: DesignationAdminSummary
}

export interface DesignationAdminMutation extends DesignationAdminItem {
  regenerate: DesignationChangeRegeneration[]
  warnings: string[]
}

export interface DesignationWritePayload {
  teacher_ci: string
  subject: string
  semester: string
  group_code: string
  academic_period: string
  designation_type: 'regular' | 'practice'
  schedule: { dia: string; hora_inicio: string; hora_fin: string }[]
  monthly_hours: number
  semester_hours: number | null
  contract_start_date: string | null
  contract_end_date: string | null
}

export interface DesignationAdminFilters {
  academic_period?: string
  q?: string
  semester?: string
  designation_type?: 'regular' | 'practice'
  status?: 'active' | 'finalized' | 'all'
  teacher_ci?: string
  page?: number
  per_page?: number
}

/** A teacher account created by the import; the temporary password is returned only in the apply response. */
export interface DesignationTeacherCredential {
  ci: string
  full_name: string
  temporary_password: string
}

export interface DesignationUploadResponse extends DesignationImportPreview {
  applied: boolean
  teacher_credentials?: DesignationTeacherCredential[]
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  per_page: number
}

export interface AttendanceFilters {
  month: number
  year: number
  page?: number
  perPage?: number
  teacherCi?: string
  status?: string
}

export interface ProcessAttendancePayload {
  upload_id: number
  month: number
  year: number
  start_date?: string   // ISO date format "YYYY-MM-DD"
  end_date?: string     // ISO date format "YYYY-MM-DD"
}

// ─── Exclusion Days ───────────────────────────────────────────────────────────
export interface ExcludedDay {
  date: string                           // ISO 8601 "YYYY-MM-DD"
  scope: 'global' | 'semester' | 'subject'
  semester_id?: string                   // required for new semester/subject exclusions; absent in legacy subject data
  subject_id?: string                    // required when scope=subject
  group_id?: string                      // required when scope=subject
  reason?: string
}

export interface DesignationOption {
  subject: string
  group_code: string
  semester: string
}

export interface DesignationOptions {
  subjects: DesignationOption[]
  semesters: string[]
  groups: string[]
}

export interface GeneratePlanillaPayload {
  month: number
  year: number
  payment_overrides: Record<string, number>
  /** Why each manual adjustment was made, by the same key; the server refuses an adjustment without one. */
  payment_override_reasons?: Record<string, string>
  start_date?: string   // ISO date format "YYYY-MM-DD"
  end_date?: string     // ISO date format "YYYY-MM-DD"
  discount_mode?: 'attendance' | 'full'  // default: "attendance"
  excluded_days?: ExcludedDay[]
}

export interface UploadBiometricPayload {
  file: File
  month: number
  year: number
  onProgress?: (progress: number) => void
}

export interface UploadDesignationsPayload {
  file: File
  academic_period: string
  confirmation_digest?: string
  onProgress?: (progress: number) => void
}

// ─── Portal Profile Update ────────────────────────────────────────────────────
export interface ProfileUpdatePayload {
  email?: string | null
  phone?: string | null
  gender?: string | null
  external_permanent?: TeacherType | null
  academic_level?: string | null
  profession?: string | null
  specialty?: string | null
  bank?: string | null
  account_number?: string | null
}

export interface PortalProfile extends ProfileUpdatePayload {
  ci: string
  full_name: string
  avatar_url: string | null
  docente_can_edit_profile: boolean
  docente_can_edit_photo: boolean
  designation_count: number
  subject_count?: number
  group_count?: number
  /** True when the teacher has RC-IVA retention: signs a retention letter instead of invoicing. */
  has_retention?: boolean
}

// ─── Portal Schedule ──────────────────────────────────────────────────────────
export interface PortalScheduleSlot {
  dia: string
  hora_inicio: string
  hora_fin: string
  horas_academicas: number
}

export interface PortalDesignationSchedule {
  subject: string
  semester: string
  group_code: string
  weekly_hours: number | null
  monthly_hours: number | null
  source_kind: 'legacy' | 'published'
  source_id: number
  source_key: string
  designation_id: number | null
  publication_id: number | null
  published_block_id: number | null
  published_assignment_id: number | null
  activity_kind: 'theory' | 'practice'
  effective_from: string | null
  effective_to: string | null
  /** Where the class is given; null when no room is registered. */
  classroom_code?: string | null
  classroom_name?: string | null
  schedule: PortalScheduleSlot[]
}

export interface PortalScheduleResponse {
  teacher_name: string
  designation_count: number
  subject_count: number
  group_count: number
  total_weekly_hours: number
  designations: PortalDesignationSchedule[]
}

// ─── Teacher Designations with Schedule ──────────────────────────────────────
export interface TeacherDesignationSchedule {
  dia: string
  hora_inicio: string
  hora_fin: string
  horas_academicas: number
}

export interface TeacherDesignationDetail {
  id: number
  source_kind: 'legacy' | 'published'
  source_id: number
  source_key: string
  designation_id: number | null
  publication_id: number | null
  published_block_id: number | null
  published_assignment_id: number | null
  activity_kind: 'theory' | 'practice'
  effective_from: string | null
  effective_to: string | null
  subject: string
  semester: string
  group_code: string
  semester_hours: number | null
  monthly_hours: number | null
  weekly_hours: number | null
  schedule: TeacherDesignationSchedule[]
  schedule_raw: string | null
}

export interface TeacherDesignationsResponse {
  teacher_ci: string
  teacher_name: string
  designation_count: number
  total_weekly_hours: number
  designations: TeacherDesignationDetail[]
}

// ─── Planilla Detail ──────────────────────────────────────────────────────────
export interface PlanillaDetailRow {
  teacher_ci: string
  teacher_name: string
  subject: string
  semester: string
  group_code: string
  source_kind: 'legacy' | 'published'
  source_key: string
  activity_kind: 'theory' | 'practice'
  effective_from: string | null
  effective_to: string | null
  base_monthly_hours: number
  absent_hours: number
  payable_hours: number
  rate_per_hour: number
  calculated_payment: number
  has_retention?: boolean
  retention_amount?: number
  final_payment?: number
  has_biometric: boolean
  late_count: number
  absent_count: number
  observations: string[]
  period_note?: string | null
}

export interface PlanillaTeacherTotal {
  teacher_ci: string
  teacher_name: string
  total_base_hours: number
  total_absent_hours: number
  total_payable_hours: number
  total_payment: number
  designation_count: number
  has_biometric: boolean
  has_retention?: boolean
  retention_amount?: number
  final_payment?: number
}

export interface PlanillaDetailResponse {
  month: number
  year: number
  total_teachers: number
  total_designations: number
  total_payment: number
  detail: PlanillaDetailRow[]
  teacher_totals: PlanillaTeacherTotal[]
  warnings: string[]
}

// ─── App Settings (admin Configuración page) ─────────────────────────────────
export interface AppSettings {
  active_academic_period: string
  company_name: string
  company_nit: string
  hourly_rate: number
  practice_hourly_rate: number
  academic_hour_minutes: number
  docente_can_edit_profile: boolean
  docente_can_edit_photo: boolean
  student_birth_date_access_enabled: boolean
  whatsapp_billing_delivery: WhatsAppBillingDeliveryStatus
  contract_representative_name: string
  contract_representative_ci: string
  contract_power_number: string
  contract_power_date: string
  contract_notary_office: string
  contract_notary_name: string
  contract_city: string
}

export interface WhatsAppBillingDeliveryStatus {
  requested_enabled: boolean
  effective_enabled: boolean
  can_enable: boolean
  blocking_reasons: string[]
  readiness: Record<string, unknown>
  worker_heartbeat_at: string | null
}

export interface WhatsAppPreferenceAdminResponse {
  teacher_ci: string
  exists: boolean
  phone_masked: string | null
  is_verified: boolean
  eligible: boolean
  consent_revision: number
  consent_source: string | null
  consented_at: string | null
  opted_out: boolean
  opted_out_at: string | null
  has_consent_evidence: boolean
  has_opt_out_evidence: boolean
}

export interface WhatsAppPreferencePutRequest {
  phone_e164: string
  is_verified: boolean
  consent_evidence_reference: string
  consent_source: 'written_record' | 'verbal_record' | 'other_documented'
  consented_at: string
}

export interface WhatsAppPreferenceOptOutRequest {
  opt_out_evidence_reference: string
}

export interface AppSettingsUpdate {
  active_academic_period?: string
  company_name?: string
  company_nit?: string
  hourly_rate?: number
  practice_hourly_rate?: number
  academic_hour_minutes?: number
  docente_can_edit_profile?: boolean
  docente_can_edit_photo?: boolean
  student_birth_date_access_enabled?: boolean
  whatsapp_billing_requested_enabled?: boolean
  contract_representative_name?: string
  contract_representative_ci?: string
  contract_power_number?: string
  contract_power_date?: string
  contract_notary_office?: string
  contract_notary_name?: string
  contract_city?: string
}

// ─── Teacher change ("Cambiar docente") and payroll simulation ──────────────

export interface TeacherDesignationSummary {
  id: number
  teacher_ci: string
  subject: string
  semester: string
  group_code: string
  designation_type: string
  monthly_hours: number | null
  weekly_hours: number | null
  schedule_raw: string | null
  contract_start_date: string | null
  contract_end_date: string | null
}

export type TeacherChangeReason = 'renuncia' | 'licencia' | 'reasignacion' | 'otro'

interface DesignationChangeRequestBase {
  academic_period: string
  effective_from: string
  incoming_teacher_ci: string
  reason: TeacherChangeReason
  /** At most 500 characters; required only when the reason is "otro". */
  note: string | null
}

export type DesignationChangeRequest =
  | (DesignationChangeRequestBase & { scope: 'designation'; designation_id: number })
  | (DesignationChangeRequestBase & { scope: 'teacher'; outgoing_teacher_ci: string })

export interface DesignationChangeItem {
  designation_id: number
  subject: string
  semester: string
  group_code: string
  designation_type: string
  outgoing_teacher_ci: string
  incoming_teacher_ci: string
  outgoing_until: string
  incoming_from: string
  incoming_until: string | null
}

export interface DesignationChangeBlocker {
  code: string
  message: string
  designation_id: number | null
  dates: string[]
}

export interface DesignationChangeWarning {
  code: string
  message: string
  designation_id: number | null
}

export interface DesignationChangePublishedBlock {
  published_assignment_id: number
  publication_id: number
  designation_id: number
  /** Same weekday value as schedule blocks ('monday'…'saturday'). */
  weekday: string
  start_time: string
  end_time: string
  subject: string
  group_code: string
  semester: string
  classroom_code: string | null
  activity_type: string
}

export interface DesignationChangeIncomingLoad {
  hours_before: number
  hours_after: number
  threshold: number
}

export interface DesignationChangeRegeneration {
  planilla: 'regular' | 'practice'
  month: number
  year: number
  status: string
}

export interface DesignationChangeTeacherImpact {
  teacher_ci: string
  teacher_name: string
  activity: 'theory' | 'practice'
  hours_before: number
  hours_after: number
  amount_before: number
  amount_after: number
}

export interface DesignationChangeImpact {
  month: number
  year: number
  teachers: DesignationChangeTeacherImpact[]
}

export interface DesignationChangePreview {
  can_apply: boolean
  items: DesignationChangeItem[]
  blockers: DesignationChangeBlocker[]
  warnings: DesignationChangeWarning[]
  published_blocks: DesignationChangePublishedBlock[]
  incoming_load: DesignationChangeIncomingLoad | null
  regenerate: DesignationChangeRegeneration[]
  impact: DesignationChangeImpact
}

export interface DesignationChangeResult {
  change_id: number
  ended_designation_ids: number[]
  created_designation_ids: number[]
  reassigned_assignment_ids: number[]
  regenerate: DesignationChangeRegeneration[]
  impact: DesignationChangeImpact
}

export interface DesignationChangeHistoryItem {
  id: number
  created_at: string
  created_by_name: string | null
  academic_period: string
  effective_from: string
  outgoing_teacher_ci: string
  outgoing_teacher_name: string
  incoming_teacher_ci: string
  incoming_teacher_name: string
  scope: 'teacher' | 'designation'
  reason: TeacherChangeReason
  note: string | null
  designation_count: number
  block_count: number
  status: 'applied' | 'reverted'
  reverted_at: string | null
  can_undo: boolean
  undo_blocked_reason: string | null
  /** Generated payrolls the undone change affected; only the undo response fills it. */
  regenerate: DesignationChangeRegeneration[]
}

export interface PublicationPayrollSimulation {
  draft_id: number
  effective_from: string
  month: number
  year: number
  teachers: DesignationChangeTeacherImpact[]
  total_before: number
  total_after: number
}

export type ClashKind = 'teacher' | 'group' | 'classroom' | 'split_group'

export interface ConflictBlockSummary {
  key: string
  semester: number | null
  group_code: string
  subject_name: string
  activity_type: string
  start_time: string
  end_time: string
  teacher_ci: string | null
  teacher_name: string | null
  classroom_code: string | null
}

export interface ScheduleClash {
  kind: ClashKind
  severity: 'conflict' | 'warning'
  weekday: string
  start_time: string
  end_time: string
  overlap_minutes: number
  teacher_ci: string | null
  group_code: string | null
  semester: number | null
  classroom_code: string | null
  keys: string[]
  blocks: ConflictBlockSummary[]
}

export interface TeacherWeeklyLoad {
  teacher_ci: string
  teacher_name: string | null
  weekly_minutes: number
  weekly_hours: number
  blocks: number
  over_threshold: boolean
}

export interface FreeSlot {
  weekday: string
  start_time: string
  end_time: string
  minutes: number
  semester?: number | null
  group_code?: string
  classroom_code?: string
}

export interface ScheduleConflictsSummary {
  conflicts: number
  warnings: number
  unassigned: number
  overloaded_teachers: number
  blocks: number
  blocks_without_room: number
}

export interface ScheduleConflictsReport {
  academic_period: string
  source: 'current' | 'draft'
  reference_date: string
  draft_id: number | null
  tolerance_minutes: number
  day_window: { start_time: string; end_time: string; min_free_minutes: number }
  load_threshold: number
  summary: ScheduleConflictsSummary
  clashes: ScheduleClash[]
  unassigned: ConflictBlockSummary[]
  teacher_loads: TeacherWeeklyLoad[]
  free_slots: { groups: FreeSlot[]; rooms: FreeSlot[] }
}

export interface ClassroomCatalogPlan {
  create: { code: string; name: string; building: string; floor: number; room: string; capacity: number }[]
  update: { code: string; changes: Record<string, [unknown, unknown]> }[]
  unchanged: number
  conflicts: { code: string; room: string; catalog_code: string }[]
}

export interface DesignationLoadBlocker {
  code: string
  designation_id: number | null
  teacher_ci: string | null
  subject: string | null
  semester: string | null
  group_code: string | null
  message: string
}

export interface DesignationLoadPreview {
  academic_period: string
  effective_from: string
  program_id: number
  draft_name: string
  digest: string
  can_apply: boolean
  counts: { designations: number; blocks: number; assignments: number }
  create: { subjects: string[]; offerings: number; groups: string[]; classrooms: string[]; availability: number }
  blockers: DesignationLoadBlocker[]
  warnings: DesignationLoadBlocker[]
  conflicts: { summary: ScheduleConflictsSummary; clashes: ScheduleClash[] }
}

export interface DesignationLoadResult {
  draft_id: number
  draft_name: string
  blocks: number
  assignments: number
  created: DesignationLoadPreview['create']
  designation_ids: number[]
  conflicts: ScheduleConflictsSummary
}

// ── Chat (shared inbox between docentes and Administración) ──
// Timestamps are naive UTC (the backend stores datetime.utcnow without an offset).

export type ChatSenderRole = 'admin' | 'docente'

export interface ChatAttachment {
  id: number
  filename: string
  content_type: string
  size_bytes: number
}

export interface ChatMessage {
  id: number
  conversation_id: number
  sender_user_id: number | null
  sender_role: ChatSenderRole
  sender_name: string | null
  body: string
  created_at: string
  attachments: ChatAttachment[]
}

export interface ChatConversation {
  id: number
  teacher_ci: string
  teacher_name: string | null
  unread_count: number
  last_message_at: string | null
}

export interface ChatThread {
  conversation: ChatConversation
  messages: ChatMessage[]
  /** True when messages older than the first one loaded exist (never set by `after` polls). */
  has_more: boolean
}

export interface ChatLastMessage {
  preview: string
  sender_role: ChatSenderRole
  created_at: string
}

export interface ChatConversationSummary extends ChatConversation {
  last_message: ChatLastMessage | null
}

export interface ChatUnreadCount {
  unread_count: number
}

/** Teachers who never logged in and would get a new temporary password (admin shared-password reset). */
export interface SharedPasswordPreview {
  count: number
}
