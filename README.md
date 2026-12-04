# BuildCorp: sistema de alquiler y control de herramientas

Aplicación web para el pañol de una constructora: dónde está cada herramienta, quién firmó por ella, cuánto se cobra y cuándo le toca mantención. Bloquea automáticamente a los contratistas con devoluciones vencidas.

- **Asignatura:** Programación Backend, Evaluación 4 (continúa el proyecto de la Evaluación 3)
- **Estudiante:** COMPLETAR
- **Frontend (EC2):** http://COMPLETAR-IP-FRONTEND/
- **API (API Gateway):** https://COMPLETAR.execute-api.us-east-1.amazonaws.com/api/v1/
- **Documentación de la API:** https://COMPLETAR.execute-api.us-east-1.amazonaws.com/api/v1/docs/
- **Administrador de Django:** https://COMPLETAR.execute-api.us-east-1.amazonaws.com/admin/

Las credenciales se entregan directamente al docente y no se publican en este repositorio.

## Arquitectura

```
                         ┌──────────────────────────────┐
Navegador ── HTTP ──────>│ EC2 frontend: Nginx          │  HTML, CSS y JavaScript
    │                    └──────────────────────────────┘
    │ HTTPS + JWT (JSON)
    v
┌──────────────────────────┐  cabecera secreta  ┌─────────────────────────────┐  TLS   ┌────────────────────┐
│ API Gateway (HTTP API)   │ ─────────────────> │ EC2 backend: Nginx,         │ ─────> │ RDS PostgreSQL     │
│ rate limit por ruta      │                    │ Gunicorn, Django REST       │        │ cifrado, privado   │
└──────────────────────────┘                    │ Framework                   │        └────────────────────┘
                                                └─────────────────────────────┘
                                                      │ rol IAM            ┌───────────────────────┐
                                                      └──────────────────> │ S3 privado: fotos     │
                                                                           │ URL prefirmadas (5 min)│
CloudWatch: métricas, alarmas y panel. SNS: avisos por correo.             └───────────────────────┘
EventBridge + Lambda: snapshot de RDS cada 7 horas (ampliación).
```

| Componente | Cómo se cumple | Dónde |
|---|---|---|
| EC2 frontend | Nginx sirve `frontend/` con cabeceras de seguridad (CSP, X-Frame-Options) | `frontend/`, `deploy/install_frontend.sh` |
| EC2 backend | Django REST Framework con Gunicorn y Nginx | `deploy/install_backend.sh` |
| RDS PostgreSQL | Instancia privada, cifrada en reposo, TLS `verify-full`, usuario propio de la aplicación | `aws/02_rds.sh`, `config/settings.py` |
| S3 | Bucket privado, SSE-S3, versionado, solo HTTPS, URL prefirmadas | `aws/03_s3.sh`, `STORAGES` en `config/settings.py` |
| API Gateway | HTTP API: 10 solicitudes/s por defecto; 2/s (ráfaga 5) para login y salud | `aws/05_api_gateway.sh` |
| CloudWatch | 5 alarmas con aviso por SNS y un panel | `aws/06_monitoreo.sh` |
| JWT | Acceso de 15 min, renovación de 8 h con rotación y lista negra | `SIMPLE_JWT`, `herramientas/api/views.py` |
| Contraseñas | Argon2id, con PBKDF2 como respaldo | `PASSWORD_HASHERS` |
| SonarQube y ZAP | Configuración y guía de ejecución | `sonar-project.properties`, `docs/SAST_DAST.md` |
| Respaldos | Automáticos de 7 días, snapshot manual y Lambda cada 7 horas | `aws/07_respaldos.sh`, `aws/lambda_respaldo.py` |

### Decisiones de seguridad

- **Nadie se salta el rate limit.** API Gateway agrega a cada solicitud la cabecera `X-Origin-Verify` con un secreto. Sin ella, Django responde 403 aunque se use la IP pública de la EC2.
- **Sin claves de AWS en el código.** El backend accede a S3 con el rol IAM de la instancia (`LabInstanceProfile`).
- **Mínimo privilegio en la base de datos.** La aplicación usa `buildcorp_app`, dueño solo de su base. La cuenta maestra de RDS se usa una vez, al instalar.
- **La firma digital no se puede alterar sin que se note.** Cada firma guarda un SHA-256 que une el trazo con los datos del préstamo.

## Requerimientos del caso

| Requerimiento | Solución |
|---|---|
| Catálogo con trazabilidad de estado | Estados Disponible, En uso, Mantenimiento y Dado de baja; cada cambio queda con fecha, usuario y motivo |
| Entrega y devolución con firma digital | Firma en pantalla, huella SHA-256 y acta |
| Mantenimientos preventivos por uso o fecha | Planes por días, horas de uso o ambos; generan órdenes y alertas |
| Alertas de morosidad y bloqueo automático | Revisión cada 15 minutos y en cada entrega |

## API REST

Todas las respuestas son JSON. Autenticación con `Authorization: Bearer <token>`.

```bash
API=https://TU-API.execute-api.us-east-1.amazonaws.com
curl -X POST $API/api/v1/auth/token -H "Content-Type: application/json" -d '{"username":"USUARIO","password":"CLAVE"}'
curl $API/api/v1/herramientas/ -H "Authorization: Bearer TOKEN_DE_ACCESO"
```

| Método y ruta | Uso |
|---|---|
| `POST /api/v1/auth/token` | Ingresar: entrega `access` y `refresh` |
| `POST /api/v1/auth/token/refresh/` | Renovar el acceso |
| `POST /api/v1/auth/logout/` | Invalidar el `refresh` |
| `GET /api/v1/auth/yo/` | Usuario, rol y permisos |
| `GET /api/v1/salud` | Estado del servicio y de la base de datos (pública) |
| `GET, POST /api/v1/herramientas/` | Listar (filtros `estado`, `search`) y crear, con foto opcional |
| `GET, PUT, PATCH, DELETE /api/v1/herramientas/{id}/` | Consultar, editar y eliminar |
| `POST /api/v1/herramientas/{id}/cambiar-estado/` | Cambiar estado con motivo |
| `GET /api/v1/herramientas/{id}/trazabilidad/` | Historial de estados |
| `CRUD /api/v1/contratistas/`, `/obras/`, `/categorias/`, `/planes/`, `/ordenes/` | Administración de datos |
| `GET, POST /api/v1/prestamos/` | Listar (`situacion=activos`, `vencidos` o `devueltos`) y registrar una entrega con firma |
| `POST /api/v1/prestamos/{id}/devolver/` | Registrar una devolución con firma |
| `GET /api/v1/alertas/`, `POST /api/v1/alertas/procesar/` | Alertas y revisión manual |
| `GET /api/v1/docs/` | Documentación interactiva (OpenAPI) |

Códigos: `400` datos inválidos, `401` sin autenticar o JWT inválido, `403` el rol no lo permite o se intentó entrar sin API Gateway, `409` una regla de negocio lo impide, `429` demasiadas solicitudes.

## Roles

| Rol | Puede |
|---|---|
| Administrador | Todo, incluido el administrador de Django |
| Bodeguero | Entregas, devoluciones, catálogo, cobros y alertas |
| Técnico | Planes, órdenes, cambios de estado y alertas de mantención |
| Supervisor | Consultar todo, sin modificar |

Usuarios de ejemplo: `admin`, `ana.admin`, `bruno.bodega`, `tania.tecnica` y `sergio.supervisor`.

## Despliegue en AWS Academy

Todo se hace desde **AWS CloudShell**. Los scripts guardan los datos que generan en `~/buildcorp-aws.env`.

```bash
git clone https://github.com/USUARIO/REPOSITORIO buildcorp && cd buildcorp
bash aws/01_red.sh          # grupos de seguridad
bash aws/02_rds.sh          # RDS cifrada (5 a 15 minutos)
bash aws/03_s3.sh           # bucket privado
bash aws/04_ec2.sh          # EC2 frontend y backend
bash aws/05_api_gateway.sh  # API Gateway con rate limit; imprime cómo instalar cada EC2
```

`05_api_gateway.sh` muestra los comandos exactos para ejecutar en cada EC2 (`deploy/install_backend.sh` y `deploy/install_frontend.sh`). Después:

```bash
bash aws/06_monitoreo.sh tu-correo@ejemplo.com   # alarmas, SNS y panel de CloudWatch
bash aws/07_respaldos.sh --lambda                # snapshot manual y respaldo cada 7 horas
bash aws/prueba_rate_limit.sh                    # evidencia del rate limit y del bloqueo directo
bash aws/evidencias.sh                           # resumen de configuración en ~/evidencias-aws.txt
bash aws/09_cerrar_ssh.sh                        # cierra el puerto 22 al terminar
```

Si reinicias el laboratorio y algo deja de responder: `bash aws/08_tras_reinicio.sh`.

En el backend, `python manage.py verificar_seguridad` muestra la conexión TLS a RDS, el algoritmo de las contraseñas y la configuración del bucket.

## Ejecución local

Requiere Python 3.12 y PostgreSQL.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env          # ajusta DB_PASSWORD y SECRET_KEY
python manage.py migrate
python manage.py cargar_demo --password "una-clave-para-probar"
python manage.py runserver    # backend en http://127.0.0.1:8000
cd frontend && python3 -m http.server 8080   # frontend en http://127.0.0.1:8080
python manage.py test         # 92 pruebas sobre PostgreSQL
```

## Limitaciones conocidas

- **El frontend se sirve por HTTP.** No hay dominio para un certificado. Las llamadas a la API sí viajan por HTTPS, porque van a API Gateway. Lo siguiente sería poner CloudFront con HTTPS delante del frontend.
- **El puerto 80 del backend está abierto a internet**, porque API Gateway no tiene IP fijas. La cabecera secreta bloquea el acceso directo. La alternativa más estricta es un VPC Link con un balanceador privado.
- **AWS WAF no se puede asociar a una HTTP API.** Requeriría una REST API o CloudFront.
- **Firma electrónica simple:** detecta alteraciones, pero no verifica la identidad con un certificado acreditado.
