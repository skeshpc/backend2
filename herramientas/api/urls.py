from django.urls import include, path, re_path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("categorias", views.CategoriaViewSet)
router.register("obras", views.ObraViewSet)
router.register("contratistas", views.ContratistaViewSet)
router.register("herramientas", views.HerramientaViewSet)
router.register("prestamos", views.PrestamoViewSet)
router.register("planes", views.PlanViewSet)
router.register("ordenes", views.OrdenViewSet)
router.register("alertas", views.AlertaViewSet)

urlpatterns = [
    # Con y sin barra final: API Gateway tiene rutas propias para estas dos, sin la barra.
    re_path(r"^auth/token/?$", views.TokenView.as_view(), name="api_token"),
    path("auth/token/refresh/", views.RenovarTokenView.as_view(), name="api_token_refresh"),
    path("auth/token/verify/", views.VerificarTokenView.as_view(), name="api_token_verify"),
    path("auth/logout/", views.cerrar_sesion, name="api_logout"),
    path("auth/yo/", views.usuario_actual, name="api_yo"),
    re_path(r"^salud/?$", views.salud, name="api_salud"),
    path("resumen/", views.resumen, name="api_resumen"),
    path("esquema/", SpectacularAPIView.as_view(), name="api_esquema"),
    path("docs/", SpectacularSwaggerView.as_view(url_name="api_esquema"), name="api_docs"),
    path("sesion/", include("rest_framework.urls")),
    path("", include(router.urls)),
]
