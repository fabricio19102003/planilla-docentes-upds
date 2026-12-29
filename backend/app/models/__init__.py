# Import all models to ensure they are registered in Base.metadata
# This is CRITICAL — SQLAlchemy needs all models imported before create_all() is called
from app.models.teacher import Teacher
from app.models.teacher_ci_alias import TeacherCiAlias
from app.models.contract_ci_correction import ContractCiCorrection
from app.models.chat import ChatAttachment, ChatConversation, ChatMessage
from app.models.support import (
    SupportAnswer, SupportAttachment, SupportCategory, SupportEvent, SupportMessage, SupportTicket,
)
from app.models.designation import Designation
from app.models.biometric import BiometricUpload, BiometricRecord
from app.models.attendance import AttendanceRecord
from app.models.planilla import PlanillaOutput
from app.models.user import User
from app.models.detail_request import DetailRequest
from app.models.report import Report
from app.models.billing_publication import BillingPublication, BillingPublicationRevision
from app.models.notification import Notification
from app.models.push_notifications import NotificationMarker, PushOutbox, PushSubscription, StudentNotification
from app.models.outbound_notification_attempt import OutboundNotificationAttempt
from app.models.activity_log import ActivityLog
from app.models.app_setting import AppSetting
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.contract import ContractDocument, ContractLine
from app.models.medicine_schedule import (
    MedicineCorrection, MedicineImportIssue, MedicineMeeting, MedicineOffering,
    MedicineScheduleVersion, MedicineSimulation, MedicineVersionEvent,
)
from app.models.academic_management import (
    AcademicGroup,
    AcademicProgram,
    AcademicScheduleBlock,
    AcademicScheduleAssignment,
    AcademicScheduleDraft,
    AcademicSchedulePublication,
    AcademicSchedulePublishedAssignment,
    AcademicSchedulePublishedBlock,
    AcademicSubject,
    Classroom,
    SubjectOffering,
    TeacherAvailability,
    HistoricalScheduleImport,
)
from app.models.designation_bootstrap import DesignationBootstrapReceipt
from app.models.teacher_change import TeacherChange
from app.models.academic_records import (
    AcademicHistoryImport,
    AcademicTerm,
    CurriculumPlan,
    CurriculumPrerequisite,
    CurriculumSubject,
    Student,
    StudentSubjectRecord,
)
from app.models.intensive_courses import (
    IntensiveCourse,
    IntensiveCourseBlock,
    IntensiveCourseSettings,
    IntensiveEnrollment,
    IntensiveEnrollmentEvent,
)
from app.models.payment_portal import PaymentPortalCutPeriod, PaymentPortalImport, PaymentPortalInstallment
from app.models.migration_documents import (
    MigrationDocumentType, StudentMigrationDocument, StudentMigrationSubmission, StudentMigrationTicket,
    StudentMigrationVerification,
)
from app.models.saads import ReenrollmentSaadsLetter, SaadsReportImport, SaadsReportRegistration
from app.models.student_portal import (
    ReenrollmentRequest,
    ReenrollmentRequestEvent,
    ReenrollmentRequestItem,
    ReenrollmentWindow,
    ReenrollmentWindowElective,
    FirstAccessCounter,
    StudentAccount,
)

__all__ = [
    "MigrationDocumentType",
    "StudentMigrationDocument",
    "StudentMigrationSubmission",
    "StudentMigrationTicket",
    "StudentMigrationVerification",
    "IntensiveCourse",
    "IntensiveCourseBlock",
    "IntensiveCourseSettings",
    "IntensiveEnrollment",
    "IntensiveEnrollmentEvent",
    "ReenrollmentRequest",
    "ReenrollmentRequestEvent",
    "ReenrollmentRequestItem",
    "ReenrollmentWindow",
    "ReenrollmentWindowElective",
    "FirstAccessCounter",
    "StudentAccount",
    "ReenrollmentSaadsLetter",
    "SaadsReportImport",
    "SaadsReportRegistration",
    "TeacherCiAlias",
    "ContractCiCorrection",
    "ChatConversation",
    "ChatMessage",
    "ChatAttachment",
    "Teacher",
    "Designation",
    "TeacherChange",
    "BiometricUpload",
    "BiometricRecord",
    "AttendanceRecord",
    "PlanillaOutput",
    "User",
    "DetailRequest",
    "Report",
    "BillingPublication",
    "BillingPublicationRevision",
    "Notification",
    "OutboundNotificationAttempt",
    "ActivityLog",
    "AppSetting",
    "PracticeAttendanceLog",
    "PracticePlanillaOutput",
    "ContractDocument",
    "ContractLine",
    "MedicineScheduleVersion",
    "MedicineOffering",
    "MedicineMeeting",
    "MedicineImportIssue",
    "MedicineCorrection",
    "MedicineVersionEvent",
    "MedicineSimulation",
    "AcademicProgram",
    "AcademicScheduleDraft",
    "AcademicScheduleBlock",
    "AcademicScheduleAssignment",
    "AcademicSchedulePublication",
    "AcademicSchedulePublishedBlock",
    "AcademicSchedulePublishedAssignment",
    "AcademicSubject",
    "SubjectOffering",
    "AcademicGroup",
    "Classroom",
    "TeacherAvailability",
    "HistoricalScheduleImport",
    "DesignationBootstrapReceipt",
]

from app.models.whatsapp_preference import WhatsAppConsentRevision, WhatsAppPreference
from app.models.billing_notification import (
    BillingMediaToken,
    BillingNotificationBatch,
    BillingWhatsAppActivationTest,
    BillingWhatsAppDispatchAuthorization,
    BillingNotificationJob,
    BillingNotificationCapacityReservation,
    BillingNotificationCapacityWindow,
    WhatsAppEvent,
)

__all__ += [
    "WhatsAppPreference",
    "WhatsAppConsentRevision",
    "BillingNotificationBatch",
    "BillingNotificationJob",
    "BillingWhatsAppActivationTest",
    "BillingWhatsAppDispatchAuthorization",
    "BillingNotificationCapacityReservation",
    "BillingNotificationCapacityWindow",
    "WhatsAppEvent",
    "BillingMediaToken",
]

from app.models.classroom_reservation import ClassroomReservation

__all__ += ["ClassroomReservation"]

from app.models.financial_tickets import FinancialTicket
from app.models.reenrollment_changes import ReenrollmentChange, ReenrollmentChangeEvent
from app.models.payment_concepts import PaymentConcept, PaymentPlantillaMapping

__all__ += [
    "FinancialTicket",
    "ReenrollmentChange",
    "ReenrollmentChangeEvent",
    "PaymentConcept",
    "PaymentPlantillaMapping",
    "PaymentPortalCutPeriod",
]
