from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import List, Literal, Optional
import json


class Settings(BaseSettings):
    DATABASE_URL: str
    ASYNC_DATABASE_URL: str
    # Connection pool of every process that imports app.database (each uvicorn worker, the notifications worker and
    # the WhatsApp worker). Connection budget against Postgres ``max_connections`` (100 in production):
    #   2 uvicorn workers x (10 + 5) = 30, notifications worker 15, optional WhatsApp worker 15  ->  45-60 at most,
    # which leaves 40+ for superuser_reserved_connections, psql/Alembic, the backup and its weekly restore check.
    # Raise these only after recomputing that sum; a longer timeout only delays the failure. ``get_db`` admits one
    # request per pooled connection and answers 503 to the one that waits more than DB_POOL_TIMEOUT seconds for a
    # slot; the pool itself raises after the same time for code that opens its own session.
    DB_POOL_SIZE: int = 10
    DB_MAX_OVERFLOW: int = 5
    DB_POOL_TIMEOUT: float = 10
    DB_POOL_RECYCLE: int = 1800
    DB_POOL_PRE_PING: bool = True
    # Postgres session limits of the app connections, in milliseconds; 0 disables one. The statement timeout stops a
    # runaway query from holding a connection; the idle-in-transaction timeout releases the locks of a request that died
    # between statements. Alembic opens its own connections and is not affected.
    DB_STATEMENT_TIMEOUT_MS: int = 30_000
    DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: int = 60_000
    CORS_ORIGINS: str = '["http://localhost:5173","http://localhost:3000"]'
    UPLOAD_DIR: str = "./data/uploads"
    BILLING_MEDIA_DIR: str = "./data/billing-media"
    CHAT_ATTACHMENTS_DIR: str = "./data/chat-attachments"
    BILLING_MEDIA_PUBLIC_BASE_URL: Optional[str] = None
    # Public origin of the web app (e.g. https://sipad.upds-cobija.cloud); the re-enrollment receipt QR points there. Unset:
    # the origin is taken from the request (X-Forwarded-Proto + Host).
    PUBLIC_APP_URL: Optional[str] = None

    # App metadata
    APP_TITLE: str = "UPDS Cobija"
    APP_DESCRIPTION: str = "Sistema académico y administrativo de la sede Cobija"
    APP_VERSION: str = "1.0.0"
    APP_ENV: str = "development"
    # Development keeps the legacy convenience bootstrap. Production must run
    # Alembic as a separate gate and set this to false.
    AUTO_SCHEMA_BOOTSTRAP: bool = True

    # Payroll constants
    # NOTE: HOURLY_RATE, COMPANY_NAME, COMPANY_NIT, and ACTIVE_ACADEMIC_PERIOD
    # are now stored in the ``app_settings`` table and managed from the admin
    # Configuración page.  Default values are seeded on first startup.
    TOLERANCE_MINUTES: int = 5  # Minutos de tolerancia para asistencia

    # JWT / Auth
    JWT_SECRET: str = "planilla-docentes-upds-secret-key-change-in-production"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 480  # 8 horas

    # Exams SSO — SIPAD signs short-lived ES256 tickets for the exam system.
    # EXAMS_SSO_PRIVATE_KEY is the P-256 private key in PEM (never logged or returned);
    # EXAMS_BASE_URL is the exam system's public URL. Both unset leaves the integration off.
    EXAMS_SSO_PRIVATE_KEY: Optional[str] = None
    EXAMS_BASE_URL: Optional[str] = None
    # Shared secret that signs (HMAC-SHA256) every request of the exam system to /api/integrations/exams/v1.
    # Unset answers 503 «integración no configurada» to all of them.
    EXAMS_INTEGRATION_SECRET: Optional[str] = None

    # Admin bootstrap — password for seed admin accounts (read by auth_service)
    ADMIN_DEFAULT_PASSWORD: Optional[str] = None

    # Docente bootstrap — temporary password for docente accounts created from designation uploads.
    # Users are forced to change it on first login via must_change_password=True.
    DOCENTE_DEFAULT_PASSWORD: str = "upds*2026"

    # Web Push (VAPID). Unset leaves sending off: notifications are still stored and shown in the portals.
    # VAPID_PUBLIC_KEY is the uncompressed P-256 point and VAPID_PRIVATE_KEY the raw key, both base64url (never logged);
    # VAPID_SUBJECT is a ``mailto:`` (or https) contact for the push services.
    VAPID_PUBLIC_KEY: Optional[str] = None
    VAPID_PRIVATE_KEY: Optional[str] = None
    VAPID_SUBJECT: Optional[str] = None

    # Outbound email / Resend integration
    # Disabled by default so billing publication never requires provider credentials.
    EMAIL_ENABLED: bool = False
    RESEND_API_KEY: Optional[str] = None
    RESEND_FROM_EMAIL: Optional[str] = None
    RESEND_API_URL: str = "https://api.resend.com"
    EMAIL_TIMEOUT_SECONDS: float = 3.0

    # Test mode — redirects ALL outbound emails to a single recipient.
    # When enabled, only ONE email is sent (first eligible docente) to verify
    # the email flow without spamming real docentes.
    EMAIL_TEST_MODE: bool = False
    EMAIL_TEST_RECIPIENT: Optional[str] = None

    # WhatsApp / Twilio Sandbox. Production senders intentionally require a
    # separate future configuration contract so a Sandbox release cannot be
    # switched to a real sender by changing only a phone number.
    WHATSAPP_ENABLED: bool = False
    # Official production dispatch is separately gated from the legacy Sandbox.
    # Both flags default false so configuration alone cannot enable sending.
    OFFICIAL_WHATSAPP_ENABLED: bool = False
    WHATSAPP_DISPATCH_ENABLED: bool = False
    BILLING_WHATSAPP_ACTIVATION_API_ENABLED: bool = False
    BILLING_WHATSAPP_ACTIVATION_DISPATCH_ENABLED: bool = False
    WHATSAPP_RECIPIENT_HMAC_KEY: Optional[str] = None
    WHATSAPP_MODE: Literal["sandbox"] = "sandbox"
    TWILIO_ACCOUNT_SID: Optional[str] = None
    TWILIO_API_KEY_SID: Optional[str] = None
    TWILIO_API_KEY_SECRET: Optional[str] = None
    TWILIO_WHATSAPP_SANDBOX_FROM: Optional[str] = None
    TWILIO_OFFICIAL_FROM: Optional[str] = None
    TWILIO_OFFICIAL_SENDER_SID: Optional[str] = None
    TWILIO_OFFICIAL_CONTENT_SID: Optional[str] = None
    TWILIO_OFFICIAL_MEDIA_MPS: float = 0.0
    TWILIO_OFFICIAL_MOVING_RECIPIENT_LIMIT: int = 0
    TWILIO_OFFICIAL_CAPACITY_WINDOW_SECONDS: int = 86400
    TWILIO_STATUS_CALLBACK_URL: Optional[str] = None
    TWILIO_INBOUND_CALLBACK_URL: Optional[str] = None
    TWILIO_AUTH_TOKEN: Optional[str] = None
    TWILIO_WHATSAPP_SANDBOX_TEST_RECIPIENT: Optional[str] = None
    TWILIO_API_BASE_URL: str = "https://api.twilio.com"
    WHATSAPP_TIMEOUT_SECONDS: float = 3.0

    @field_validator(
        "ADMIN_DEFAULT_PASSWORD",
        "RESEND_API_KEY",
        "RESEND_FROM_EMAIL",
        "EMAIL_TEST_RECIPIENT",
        "TWILIO_ACCOUNT_SID",
        "TWILIO_API_KEY_SID",
        "TWILIO_API_KEY_SECRET",
        "TWILIO_WHATSAPP_SANDBOX_FROM",
        "TWILIO_OFFICIAL_FROM",
        "TWILIO_OFFICIAL_SENDER_SID",
        "TWILIO_OFFICIAL_CONTENT_SID",
        "BILLING_MEDIA_PUBLIC_BASE_URL",
        "PUBLIC_APP_URL",
        "TWILIO_STATUS_CALLBACK_URL",
        "TWILIO_INBOUND_CALLBACK_URL",
        "TWILIO_AUTH_TOKEN",
        "TWILIO_WHATSAPP_SANDBOX_TEST_RECIPIENT",
        "WHATSAPP_RECIPIENT_HMAC_KEY",
        "EXAMS_SSO_PRIVATE_KEY",
        "EXAMS_BASE_URL",
        "EXAMS_INTEGRATION_SECRET",
        "VAPID_PUBLIC_KEY",
        "VAPID_PRIVATE_KEY",
        "VAPID_SUBJECT",
        mode="before",
    )
    @classmethod
    def normalize_blank_optional_strings(cls, value):
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def validate_activation_recipient_hmac_key(self) -> "Settings":
        activation_enabled = (
            self.BILLING_WHATSAPP_ACTIVATION_API_ENABLED
            or self.BILLING_WHATSAPP_ACTIVATION_DISPATCH_ENABLED
        )
        key = self.WHATSAPP_RECIPIENT_HMAC_KEY
        if activation_enabled and (key is None or len(key.encode("utf-8")) < 32):
            raise ValueError(
                "WHATSAPP_RECIPIENT_HMAC_KEY must be at least 32 bytes when activation is enabled"
            )
        return self

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
    )

    def get_cors_origins(self) -> List[str]:
        """Parse CORS_ORIGINS from JSON string to list."""
        try:
            return json.loads(self.CORS_ORIGINS)
        except (json.JSONDecodeError, TypeError):
            return ["http://localhost:5173", "http://localhost:3000"]


settings = Settings()
