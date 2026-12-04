"""Muestra evidencia de los controles de seguridad, sin revelar secretos."""
import boto3
from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import identify_hasher
from django.core.management.base import BaseCommand
from django.db import connection


class Command(BaseCommand):
    help = "Revisa TLS hacia PostgreSQL, el hashing de contraseñas y la configuración del bucket S3."

    def handle(self, *args, **options):
        self.titulo("Base de datos")
        with connection.cursor() as cursor:
            cursor.execute("SELECT version()")
            self.linea("Servidor", cursor.fetchone()[0].split(",")[0])
            cursor.execute("SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid()")
            ssl, version, cifrado = cursor.fetchone()
            self.linea("Conexión cifrada con TLS", "sí" if ssl else "NO")
            if ssl:
                self.linea("Protocolo y cifrado", f"{version}, {cifrado}")
            cursor.execute("SELECT current_user")
            self.linea("Usuario de la aplicación", cursor.fetchone()[0])
        self.linea("Host", settings.DATABASES["default"]["HOST"])
        self.linea("sslmode", settings.DATABASES["default"]["OPTIONS"].get("sslmode"))

        self.titulo("Contraseñas")
        self.linea("Algoritmo preferido", settings.PASSWORD_HASHERS[0].rsplit(".", 1)[1])
        for usuario in get_user_model().objects.order_by("username")[:5]:
            algoritmo = identify_hasher(usuario.password).algorithm if usuario.password else "sin contraseña"
            self.linea(usuario.username, f"{algoritmo}, guardado como {usuario.password[:30]}…")

        self.titulo("Amazon S3")
        if not settings.USE_S3:
            self.linea("Uso de S3", "desactivado (USE_S3=False)")
            return
        bucket = settings.STORAGES["default"]["OPTIONS"]["bucket_name"]
        self.linea("Bucket", bucket)
        s3 = boto3.client("s3", region_name=settings.STORAGES["default"]["OPTIONS"]["region_name"])
        consultas = {
            "Cifrado en reposo": lambda: s3.get_bucket_encryption(Bucket=bucket)["ServerSideEncryptionConfiguration"]["Rules"][0]["ApplyServerSideEncryptionByDefault"]["SSEAlgorithm"],
            "Block Public Access": lambda: "activado" if all(s3.get_public_access_block(Bucket=bucket)["PublicAccessBlockConfiguration"].values()) else "INCOMPLETO",
            "Versionado": lambda: s3.get_bucket_versioning(Bucket=bucket).get("Status", "desactivado"),
            "Objetos en media/": lambda: s3.list_objects_v2(Bucket=bucket, Prefix="media/").get("KeyCount", 0),
        }
        for nombre, consulta in consultas.items():
            try:
                self.linea(nombre, consulta())
            except (BotoCoreError, ClientError) as error:
                self.linea(nombre, f"no se pudo consultar ({error.__class__.__name__})")

    def titulo(self, texto):
        self.stdout.write(self.style.MIGRATE_HEADING(f"\n{texto}"))

    def linea(self, nombre, valor):
        self.stdout.write(f"  {nombre}: {valor}")
