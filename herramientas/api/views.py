"""API REST. Comparte con la web las mismas reglas, ubicadas en services.py."""
from django.db import connection
from django.db.models import Count, ProtectedError
from drf_spectacular.utils import extend_schema
from rest_framework import filters, mixins, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes, throttle_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import exception_handler
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView, TokenVerifyView

from .. import services
from ..models import (
    Alerta, Categoria, Contratista, Herramienta, Obra, OrdenMantenimiento, PlanMantenimiento, Prestamo,
)
from ..views import ip_cliente
from . import serializers as s
from .permissions import requiere


def manejar_excepciones(error, contexto):
    """Convierte errores de negocio y borrados protegidos en respuestas claras."""
    if isinstance(error, services.ReglaNegocio):
        return Response({"detail": error.mensaje}, status=error.codigo_http)
    if isinstance(error, ProtectedError):
        return Response(
            {"detail": "No se puede eliminar: tiene registros asociados."}, status=status.HTTP_409_CONFLICT
        )
    return exception_handler(error, contexto)


class LimiteIngresoPorIP(ScopedRateThrottle):
    """Cuenta los intentos de ingreso por la IP real del cliente, no por la de API Gateway."""

    def get_ident(self, request):
        return ip_cliente(request)


class TokenView(TokenObtainPairView):
    """Recibe usuario y contraseña y entrega un JWT de acceso (15 min) y uno de renovación (8 h)."""

    throttle_classes = [LimiteIngresoPorIP]
    throttle_scope = "token"


class RenovarTokenView(TokenRefreshView):
    """Entrega un JWT de acceso nuevo. El de renovación usado queda en la lista negra."""


class VerificarTokenView(TokenVerifyView):
    """Comprueba que un JWT sea válido y no esté vencido."""


@extend_schema(request=s.CerrarSesionSerializer, responses={205: None})
@api_view(["POST"])
@permission_classes([IsAuthenticated])
def cerrar_sesion(request):
    """Invalida el JWT de renovación: ya no sirve para pedir accesos nuevos."""
    datos = s.CerrarSesionSerializer(data=request.data)
    datos.is_valid(raise_exception=True)
    try:
        token = RefreshToken(datos.validated_data["refresh"])
        if str(token.get("user_id")) != str(request.user.pk):
            return Response({"detail": "El token no pertenece a este usuario."}, status=status.HTTP_400_BAD_REQUEST)
        token.blacklist()
    except TokenError:
        return Response({"detail": "El token de renovación no es válido o ya venció."}, status=status.HTTP_400_BAD_REQUEST)
    return Response(status=status.HTTP_205_RESET_CONTENT)


@extend_schema(responses=s.UsuarioActualSerializer)
@api_view(["GET"])
@permission_classes([IsAuthenticated])
def usuario_actual(request):
    """Datos y permisos del usuario autenticado, para que el frontend muestre solo lo que puede hacer."""
    return Response(s.UsuarioActualSerializer(request.user).data)


@extend_schema(responses={200: dict, 503: dict})
@api_view(["GET"])
@permission_classes([AllowAny])
@throttle_classes([])
def salud(request):
    """Comprueba que Django responde y que llega a la base de datos. Sin datos sensibles."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        return Response({"estado": "error", "base_de_datos": "sin conexión"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response({"estado": "ok", "base_de_datos": "ok"})


class AccionesMixin:
    """Permite declarar en cada ViewSet un permiso propio para cada acción."""

    permisos_por_accion = {}

    def get_permissions(self):
        codigo = self.permisos_por_accion.get(self.action)
        if codigo:
            return [requiere(codigo)()]
        return super().get_permissions()


class CategoriaViewSet(viewsets.ModelViewSet):
    queryset = Categoria.objects.all()
    serializer_class = s.CategoriaSerializer


class ObraViewSet(viewsets.ModelViewSet):
    queryset = Obra.objects.all()
    serializer_class = s.ObraSerializer


class ContratistaViewSet(AccionesMixin, viewsets.ModelViewSet):
    queryset = Contratista.objects.all()
    serializer_class = s.ContratistaSerializer
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["razon_social", "rut", "contacto"]
    ordering_fields = ["razon_social", "bloqueado"]
    permisos_por_accion = {"bloquear": "gestionar_bloqueo", "desbloquear": "gestionar_bloqueo"}

    @action(detail=True, methods=["post"])
    def bloquear(self, request, pk=None):
        contratista = services.bloquear_contratista(self.get_object(), request.data.get("motivo"))
        return Response(self.get_serializer(contratista).data)

    @action(detail=True, methods=["post"])
    def desbloquear(self, request, pk=None):
        contratista = services.desbloquear_contratista(self.get_object())
        return Response(self.get_serializer(contratista).data)


class HerramientaViewSet(AccionesMixin, viewsets.ModelViewSet):
    queryset = Herramienta.objects.select_related("categoria")
    serializer_class = s.HerramientaSerializer
    permisos_por_accion = {"cambiar_estado": "cambiar_estado", "trazabilidad": "view_movimientoestado"}
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["codigo", "nombre", "marca", "modelo", "numero_serie"]
    ordering_fields = ["codigo", "nombre", "estado", "horas_uso"]

    def get_queryset(self):
        queryset = super().get_queryset()
        estado = self.request.query_params.get("estado")
        if estado:
            queryset = queryset.filter(estado=estado)
        categoria = self.request.query_params.get("categoria")
        if categoria and categoria.isdigit():
            queryset = queryset.filter(categoria_id=categoria)
        return queryset

    def perform_create(self, serializer):
        services.registrar_alta(serializer.save(), self.request.user)

    def perform_destroy(self, instancia):
        foto = instancia.foto.name if instancia.foto else None
        instancia.delete()
        if foto:
            instancia.foto.storage.delete(foto)

    @action(detail=True, methods=["post"], url_path="cambiar-estado")
    def cambiar_estado(self, request, pk=None):
        datos = s.CambioEstadoSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        herramienta = self.get_object()
        services.cambiar_estado(herramienta, datos.validated_data["estado"], request.user, datos.validated_data["motivo"])
        herramienta.refresh_from_db()
        return Response(self.get_serializer(herramienta).data)

    @action(detail=True, methods=["get"])
    def trazabilidad(self, request, pk=None):
        movimientos = self.get_object().movimientos.select_related("usuario")
        return Response(s.MovimientoSerializer(movimientos, many=True).data)


class PrestamoViewSet(AccionesMixin, mixins.CreateModelMixin, viewsets.ReadOnlyModelViewSet):
    """POST registra una entrega con firma. Un préstamo no se edita ni se elimina."""

    queryset = Prestamo.objects.select_related("herramienta", "contratista", "obra")
    filter_backends = [filters.SearchFilter]
    search_fields = ["herramienta__codigo", "herramienta__nombre", "contratista__razon_social", "responsable_nombre"]
    permisos_por_accion = {"create": "registrar_entrega", "devolver": "registrar_devolucion"}

    def get_serializer_class(self):
        if self.action == "create":
            return s.EntregaSerializer
        if self.action == "devolver":
            return s.DevolucionSerializer
        if self.action == "retrieve":
            return s.PrestamoDetalleSerializer
        return s.PrestamoSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        situacion = self.request.query_params.get("situacion")
        if situacion == "activos":
            queryset = queryset.activos()
        elif situacion == "vencidos":
            queryset = queryset.vencidos()
        elif situacion == "devueltos":
            queryset = queryset.filter(fecha_devolucion__isnull=False).order_by("-fecha_devolucion")
        return queryset

    def create(self, request, *args, **kwargs):
        datos = s.EntregaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        prestamo = services.registrar_entrega(
            usuario=request.user, ip=ip_cliente(request), **datos.validated_data
        )
        return Response(s.PrestamoDetalleSerializer(prestamo).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def devolver(self, request, pk=None):
        datos = s.DevolucionSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        prestamo = services.registrar_devolucion(
            prestamo=self.get_object(), usuario=request.user, ip=ip_cliente(request), **datos.validated_data
        )
        return Response(s.PrestamoDetalleSerializer(prestamo).data)


class PlanViewSet(viewsets.ModelViewSet):
    queryset = PlanMantenimiento.objects.select_related("herramienta")
    serializer_class = s.PlanSerializer


class OrdenViewSet(AccionesMixin, viewsets.ModelViewSet):
    queryset = OrdenMantenimiento.objects.select_related("herramienta")
    serializer_class = s.OrdenSerializer
    permisos_por_accion = {"iniciar": "ejecutar_orden", "completar": "ejecutar_orden", "cancelar": "ejecutar_orden"}

    @action(detail=True, methods=["post"])
    def iniciar(self, request, pk=None):
        return Response(self.get_serializer(services.iniciar_orden(self.get_object(), request.user)).data)

    @action(detail=True, methods=["post"])
    def completar(self, request, pk=None):
        datos = s.CompletarOrdenSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        orden = services.completar_orden(
            self.get_object(), request.user, datos.validated_data["trabajo_realizado"], datos.validated_data["costo"]
        )
        return Response(self.get_serializer(orden).data)

    @action(detail=True, methods=["post"])
    def cancelar(self, request, pk=None):
        return Response(self.get_serializer(services.cancelar_orden(self.get_object(), request.user)).data)


class AlertaViewSet(AccionesMixin, viewsets.ReadOnlyModelViewSet):
    queryset = Alerta.objects.all()
    serializer_class = s.AlertaSerializer
    permisos_por_accion = {"atender": "atender_alerta", "procesar": "atender_alerta"}

    def get_queryset(self):
        queryset = super().get_queryset().visibles_para(self.request.user)
        if self.request.query_params.get("abiertas"):
            queryset = queryset.filter(resuelta_en__isnull=True)
        return queryset

    @action(detail=True, methods=["post"])
    def atender(self, request, pk=None):
        return Response(self.get_serializer(services.atender_alerta(self.get_object(), request.user)).data)

    @action(detail=False, methods=["post"])
    def procesar(self, request):
        return Response(services.procesar_alertas())


@extend_schema(responses=dict)
@api_view(["GET"])
@permission_classes([IsAuthenticated])
def resumen(request):
    """Datos breves que la interfaz consulta en segundo plano para mantener al día el aviso de alertas."""
    conteo = {fila["estado"]: fila["total"] for fila in Herramienta.objects.values("estado").annotate(total=Count("id"))}
    datos = {
        "herramientas": {estado: conteo.get(estado, 0) for estado in Herramienta.Estado.values},
        "alertas_pendientes": 0,
    }
    if request.user.has_perm("herramientas.view_alerta"):
        datos["alertas_pendientes"] = Alerta.objects.visibles_para(request.user).filter(
            resuelta_en__isnull=True, atendida_en__isnull=True
        ).count()
    if request.user.has_perm("herramientas.view_prestamo"):
        datos["prestamos_activos"] = Prestamo.objects.activos().count()
        datos["prestamos_vencidos"] = Prestamo.objects.vencidos().count()
    if request.user.has_perm("herramientas.view_contratista"):
        datos["contratistas_bloqueados"] = Contratista.objects.filter(bloqueado=True).count()
    return Response(datos)
