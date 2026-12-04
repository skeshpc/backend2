"""Configuración del proyecto BuildCorp. Los valores sensibles viven en el archivo .env."""
import os
from datetime import timedelta
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env_bool(nombre, defecto=False):
    return os.getenv(nombre, str(defecto)).strip().lower() in {"1", "true", "yes", "si", "sí"}


def env_lista(nombre, defecto=""):
    return [valor.strip() for valor in os.getenv(nombre, defecto).split(",") if valor.strip()]


DEBUG = env_bool("DEBUG", False)

SECRET_KEY = os.getenv("SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise ImproperlyConfigured("Define SECRET_KEY en el archivo .env")
    SECRET_KEY = "solo-para-desarrollo-local"

ALLOWED_HOSTS = env_lista("ALLOWED_HOSTS", "127.0.0.1,localhost")
CSRF_TRUSTED_ORIGINS = env_lista("CSRF_TRUSTED_ORIGINS")

# API Gateway agrega esta cabecera secreta a cada solicitud. Si está definida, el backend
# rechaza todo lo que no venga de API Gateway, así nadie puede saltarse el rate limit
# entrando directo a la IP de la EC2. Vacía en desarrollo local.
ORIGEN_SECRETO = os.getenv("ORIGEN_SECRETO", "")
# Detrás de API Gateway, Nginx entrega el dominio público y el protocolo original.
USE_X_FORWARDED_HOST = bool(ORIGEN_SECRETO)

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "drf_spectacular",
    "storages",
    "herramientas",
]

MIDDLEWARE = [
    "herramientas.middleware.VerificarOrigenAPIGateway",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "herramientas.context_processors.alertas_abiertas",
            ],
        },
    },
]

# Base de datos: PostgreSQL. En AWS es Amazon RDS, en una red separada de la EC2 backend.
# Con DB_SSLMODE=verify-full la conexión va cifrada con TLS y se verifica el certificado de RDS.
_opciones_db = {"sslmode": os.getenv("DB_SSLMODE", "prefer")}
if os.getenv("DB_SSLROOTCERT"):
    _opciones_db["sslrootcert"] = os.getenv("DB_SSLROOTCERT")

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("DB_NAME", "buildcorp"),
        "USER": os.getenv("DB_USER", "buildcorp"),
        "PASSWORD": os.getenv("DB_PASSWORD", ""),
        "HOST": os.getenv("DB_HOST", "127.0.0.1"),
        "PORT": os.getenv("DB_PORT", "5432"),
        "CONN_MAX_AGE": 60,
        "CONN_HEALTH_CHECKS": True,
        "OPTIONS": _opciones_db,
    }
}

# Contraseñas: Argon2id primero. Las guardadas con otro algoritmo se actualizan al ingresar.
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher",
    "django.contrib.auth.hashers.ScryptPasswordHasher",
]

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "es-cl"
TIME_ZONE = "America/Santiago"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "media/"
MEDIA_ROOT = BASE_DIR / "media"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}

# Archivos de la aplicación (fotos de herramientas) en un bucket S3 privado.
# Las credenciales vienen del rol IAM de la EC2 (LabInstanceProfile): no hay claves en el código.
# Cada archivo se entrega con una URL prefirmada que vence a los pocos minutos.
USE_S3 = env_bool("USE_S3", False)
if USE_S3:
    STORAGES["default"] = {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            "bucket_name": os.getenv("AWS_STORAGE_BUCKET_NAME", ""),
            "region_name": os.getenv("AWS_S3_REGION_NAME", "us-east-1"),
            "location": "media",
            "default_acl": None,
            "file_overwrite": False,
            "querystring_auth": True,
            "querystring_expire": int(os.getenv("AWS_URL_PREFIRMADA_SEGUNDOS", "300")),
            "signature_version": "s3v4",
            "addressing_style": "virtual",
            "object_parameters": {"ServerSideEncryption": "AES256", "CacheControl": "private, max-age=300"},
        },
    }
FOTO_MAX_BYTES = 3 * 1024 * 1024

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGIN_URL = "login"
LOGIN_REDIRECT_URL = "panel"
LOGOUT_REDIRECT_URL = "login"

# Sesiones y seguridad
SESSION_COOKIE_AGE = 60 * 60 * 8  # una jornada de 8 horas
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = env_bool("SESSION_COOKIE_SECURE", False)
CSRF_COOKIE_SECURE = env_bool("CSRF_COOKIE_SECURE", False)
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

REST_FRAMEWORK = {
    # El frontend usa JWT. La sesión queda para el administrador de Django y la API navegable.
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework_simplejwt.authentication.JWTAuthentication",
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "herramientas.api.permissions.PermisosDeModelo",
    ],
    "DEFAULT_PAGINATION_CLASS": "herramientas.api.paginacion.Paginacion",
    "EXCEPTION_HANDLER": "herramientas.api.views.manejar_excepciones",
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    # Segunda barrera tras el rate limit de API Gateway: intentos de ingreso por IP de origen.
    "DEFAULT_THROTTLE_RATES": {"token": "10/min"},
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(os.getenv("JWT_ACCESS_MINUTOS", "15"))),
    "REFRESH_TOKEN_LIFETIME": timedelta(hours=int(os.getenv("JWT_REFRESH_HORAS", "8"))),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "ALGORITHM": "HS256",
    "AUTH_HEADER_TYPES": ("Bearer",),
}

SPECTACULAR_SETTINGS = {
    "TITLE": "BuildCorp API",
    "DESCRIPTION": "Alquiler y control de herramientas. Autenticación con JWT (Bearer).",
    "VERSION": "1.0.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "SCHEMA_PATH_PREFIX": "/api/v1",
}

# El frontend vive en otra EC2, así que el navegador pide permiso CORS. Solo ese origen.
CORS_ALLOWED_ORIGINS = env_lista("CORS_ALLOWED_ORIGINS")
CORS_URLS_REGEX = r"^/api/.*$"
CORS_PREFLIGHT_MAX_AGE = 600

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {"django.request": {"level": "ERROR"}, "django.security.csrf": {"level": "WARNING"}},
}

# Reglas de negocio configurables
MORA_DIAS_GRACIA = int(os.getenv("MORA_DIAS_GRACIA", "0"))
RECARGO_MORA_PORCENTAJE = int(os.getenv("RECARGO_MORA_PORCENTAJE", "50"))
MANTENCION_AVISO_DIAS = int(os.getenv("MANTENCION_AVISO_DIAS", "7"))
