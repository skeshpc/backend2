import re
import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from PIL import Image, UnidentifiedImageError

FORMATOS_FOTO = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}


def normalizar_rut(valor):
    """Convierte '12.345.678-5' en '12345678-5'."""
    limpio = re.sub(r"[^0-9kK]", "", valor or "").upper()
    if len(limpio) < 2:
        return limpio
    return f"{limpio[:-1]}-{limpio[-1]}"


def digito_verificador(cuerpo):
    """Calcula el dígito verificador del RUT chileno con el algoritmo módulo 11."""
    suma = 0
    multiplicador = 2
    for digito in reversed(str(cuerpo)):
        suma += int(digito) * multiplicador
        multiplicador = 2 if multiplicador == 7 else multiplicador + 1
    resto = 11 - (suma % 11)
    return {11: "0", 10: "K"}.get(resto, str(resto))


def validar_rut(valor):
    rut = normalizar_rut(valor)
    if not re.fullmatch(r"\d{7,8}-[\dK]", rut):
        raise ValidationError("Escribe el RUT con este formato: 12.345.678-5.")
    cuerpo, digito = rut.split("-")
    if digito_verificador(cuerpo) != digito:
        raise ValidationError("El dígito verificador del RUT no es correcto.")


def validar_foto(archivo):
    """Acepta solo imágenes reales (no basta la extensión) y limita su tamaño."""
    if archivo.size > settings.FOTO_MAX_BYTES:
        raise ValidationError("La foto pesa más de 3 MB. Usa una imagen más liviana.")
    posicion = archivo.tell() if hasattr(archivo, "tell") else 0
    try:
        with Image.open(archivo) as imagen:
            formato = imagen.format
            imagen.verify()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise ValidationError("El archivo no es una imagen válida.")
    finally:
        if hasattr(archivo, "seek"):
            archivo.seek(posicion)
    if formato not in FORMATOS_FOTO:
        raise ValidationError("Sube la foto en formato JPG, PNG o WebP.")


def ruta_foto(instancia, nombre_original):
    """Nombre aleatorio: no se reutiliza el nombre que manda el usuario."""
    extension = nombre_original.rsplit(".", 1)[-1].lower() if "." in nombre_original else "jpg"
    if extension not in {"jpg", "jpeg", "png", "webp"}:
        extension = "jpg"
    return f"herramientas/{uuid.uuid4().hex}.{extension}"
