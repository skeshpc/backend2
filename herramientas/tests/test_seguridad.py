"""Pruebas de los controles agregados en la Evaluación 4: hashing, origen, CORS y S3."""
import io
from unittest import mock

import boto3
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, identify_hasher
from django.core.files.storage import storages
from django.db import connection
from django.test import TestCase, override_settings
from moto import mock_aws
from PIL import Image
from rest_framework.test import APIClient

from herramientas import roles
from herramientas.models import Categoria, Herramienta


def imagen_png(ancho=40, alto=30):
    salida = io.BytesIO()
    Image.new("RGB", (ancho, alto), (32, 65, 59)).save(salida, format="PNG")
    salida.seek(0)
    salida.name = "foto.png"
    return salida


class HashTests(TestCase):
    def test_la_contrasena_se_guarda_con_argon2_y_nunca_en_texto_plano(self):
        usuario = get_user_model().objects.create_user("ana", password="Clave-Segura-2026")
        guardado = get_user_model().objects.get(pk=usuario.pk).password
        self.assertNotIn("Clave-Segura-2026", guardado)
        self.assertTrue(guardado.startswith("argon2$argon2id$"))
        self.assertEqual(identify_hasher(guardado).algorithm, "argon2")
        self.assertTrue(check_password("Clave-Segura-2026", guardado))

    def test_misma_contrasena_produce_hashes_distintos_por_la_sal(self):
        uno = get_user_model().objects.create_user("uno", password="Igual-2026-x")
        dos = get_user_model().objects.create_user("dos", password="Igual-2026-x")
        self.assertNotEqual(uno.password, dos.password)

    def test_hash_antiguo_pbkdf2_se_actualiza_al_ingresar(self):
        from django.contrib.auth.hashers import make_password

        usuario = get_user_model().objects.create(username="viejo", password=make_password("Clave-Vieja-2026", hasher="pbkdf2_sha256"))
        self.assertTrue(usuario.password.startswith("pbkdf2_sha256$"))
        APIClient().post("/api/v1/auth/token/", {"username": "viejo", "password": "Clave-Vieja-2026"})
        usuario.refresh_from_db()
        self.assertTrue(usuario.password.startswith("argon2$"))


class OrigenTests(TestCase):
    @override_settings(ORIGEN_SECRETO="secreto-de-prueba")
    def test_sin_cabecera_de_api_gateway_se_rechaza(self):
        respuesta = self.client.get("/api/v1/salud/")
        self.assertEqual(respuesta.status_code, 403)
        self.assertIn("API Gateway", respuesta.json()["detail"])
        self.assertEqual(self.client.get("/api/v1/salud/", HTTP_X_ORIGIN_VERIFY="otro").status_code, 403)
        self.assertEqual(self.client.get("/admin/").status_code, 403)

    @override_settings(
        ORIGEN_SECRETO="secreto-de-prueba", USE_X_FORWARDED_HOST=True,
        ALLOWED_HOSTS=["abc.execute-api.us-east-1.amazonaws.com"],
    )
    def test_con_cabecera_correcta_responde_y_conoce_el_dominio_publico(self):
        respuesta = self.client.get(
            "/api/v1/salud/", HTTP_X_ORIGIN_VERIFY="secreto-de-prueba",
            HTTP_X_FORWARDED_HOST="abc.execute-api.us-east-1.amazonaws.com", HTTP_X_FORWARDED_PROTO="https",
        )
        self.assertEqual(respuesta.status_code, 200)

    @override_settings(ORIGEN_SECRETO="secreto-de-prueba")
    def test_ip_del_cliente_viene_de_api_gateway(self):
        from django.test import RequestFactory

        from herramientas.views import ip_cliente

        solicitud = RequestFactory().get("/", HTTP_X_BC_CLIENT_IP="200.1.2.3", REMOTE_ADDR="127.0.0.1")
        self.assertEqual(ip_cliente(solicitud), "200.1.2.3")


class CorsTests(TestCase):
    @override_settings(CORS_ALLOWED_ORIGINS=["http://3.3.3.3"])
    def test_solo_el_frontend_autorizado_recibe_permiso_cors(self):
        permitido = self.client.options(
            "/api/v1/herramientas/", HTTP_ORIGIN="http://3.3.3.3", HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET"
        )
        self.assertEqual(permitido["Access-Control-Allow-Origin"], "http://3.3.3.3")
        ajeno = self.client.options(
            "/api/v1/herramientas/", HTTP_ORIGIN="http://malo.example", HTTP_ACCESS_CONTROL_REQUEST_METHOD="GET"
        )
        self.assertNotIn("Access-Control-Allow-Origin", ajeno)


S3_PRUEBA = {
    "default": {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            "bucket_name": "buildcorp-pruebas", "region_name": "us-east-1", "location": "media",
            "default_acl": None, "file_overwrite": False, "querystring_auth": True, "querystring_expire": 300,
            "signature_version": "s3v4", "object_parameters": {"ServerSideEncryption": "AES256"},
        },
    },
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


@mock_aws
@override_settings(STORAGES=S3_PRUEBA)
class FotoS3Tests(TestCase):
    def setUp(self):
        roles.sincronizar_roles()
        storages._storages = {}
        self.s3 = boto3.client("s3", region_name="us-east-1")
        self.s3.create_bucket(Bucket="buildcorp-pruebas")
        admin = get_user_model().objects.create_user("admin4", password="Clave-Prueba-2026")
        admin.groups.add(roles_grupo(roles.ADMINISTRADOR))
        self.api = APIClient()
        self.api.force_authenticate(admin)
        self.categoria = Categoria.objects.create(nombre="Corte")

    def tearDown(self):
        storages._storages = {}

    def test_subir_foto_la_guarda_cifrada_en_s3_y_entrega_url_prefirmada(self):
        respuesta = self.api.post("/api/v1/herramientas/", {
            "codigo": "s3-1", "nombre": "Sierra", "categoria": self.categoria.pk, "foto": imagen_png(),
        }, format="multipart")
        self.assertEqual(respuesta.status_code, 201, respuesta.data)
        herramienta = Herramienta.objects.get(codigo="S3-1")
        clave = f"media/{herramienta.foto.name}"
        self.assertTrue(clave.startswith("media/herramientas/") and clave.endswith(".png"))
        objeto = self.s3.head_object(Bucket="buildcorp-pruebas", Key=clave)
        self.assertEqual(objeto["ServerSideEncryption"], "AES256")
        url = respuesta.data["foto_url"]
        self.assertIn("X-Amz-Signature=", url)
        self.assertIn("X-Amz-Expires=300", url)

    def test_reemplazar_y_eliminar_borran_la_foto_anterior(self):
        creada = self.api.post("/api/v1/herramientas/", {
            "codigo": "s3-2", "nombre": "Sierra", "categoria": self.categoria.pk, "foto": imagen_png(),
        }, format="multipart").data
        ruta = f"/api/v1/herramientas/{creada['id']}/"
        self.api.patch(ruta, {"foto": imagen_png(50, 50)}, format="multipart")
        self.assertEqual(self.s3.list_objects_v2(Bucket="buildcorp-pruebas")["KeyCount"], 1)
        self.api.delete(ruta)
        self.assertEqual(self.s3.list_objects_v2(Bucket="buildcorp-pruebas")["KeyCount"], 0)

    def test_rechaza_archivos_que_no_son_imagenes(self):
        falso = io.BytesIO(b"<script>alert(1)</script>")
        falso.name = "foto.png"
        respuesta = self.api.post("/api/v1/herramientas/", {
            "codigo": "s3-3", "nombre": "Sierra", "categoria": self.categoria.pk, "foto": falso,
        }, format="multipart")
        self.assertEqual(respuesta.status_code, 400)
        self.assertIn("foto", respuesta.data)

    def test_rechaza_fotos_demasiado_grandes(self):
        with override_settings(FOTO_MAX_BYTES=100):
            respuesta = self.api.post("/api/v1/herramientas/", {
                "codigo": "s3-4", "nombre": "Sierra", "categoria": self.categoria.pk, "foto": imagen_png(),
            }, format="multipart")
        self.assertEqual(respuesta.status_code, 400)


def roles_grupo(nombre):
    from django.contrib.auth.models import Group

    return Group.objects.get(name=nombre)


class ConexionTLSTests(TestCase):
    def test_la_configuracion_acepta_modo_tls(self):
        self.assertIn("sslmode", connection.settings_dict["OPTIONS"])
