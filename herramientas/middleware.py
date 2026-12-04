import hmac

from django.conf import settings
from django.http import JsonResponse


class VerificarOrigenAPIGateway:
    """Rechaza las solicitudes que no traen la cabecera secreta que agrega API Gateway.

    Sin esto, cualquiera podría usar la IP pública de la EC2 y saltarse el rate limit.
    Se desactiva cuando ORIGEN_SECRETO está vacío (desarrollo local y pruebas).
    """

    CABECERA = "HTTP_X_ORIGIN_VERIFY"

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        secreto = settings.ORIGEN_SECRETO
        if secreto:
            recibido = request.META.get(self.CABECERA, "")
            if not hmac.compare_digest(recibido.encode(), secreto.encode()):
                return JsonResponse(
                    {"detail": "Acceso directo no permitido. Usa la URL de API Gateway."}, status=403
                )
        return self.get_response(request)
