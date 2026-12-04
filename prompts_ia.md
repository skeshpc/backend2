# Registro de apoyo de inteligencia artificial

**Herramienta:** Claude (Anthropic), modelo Claude Opus 5.5.

## Evaluación 3: construcción del proyecto

**Fecha:** 1 de noviembre de 2026.

**Prompt:** se entregó el enunciado completo de la Evaluación 3 (caso BuildCorp y requerimientos técnicos) con la instrucción "necesito hacer esto".

**Apoyo recibido:** primera versión de modelos, reglas de negocio, Django Admin, API REST, interfaz web, pruebas y scripts de despliegue en una EC2.

## Evaluación 4: arquitectura AWS y seguridad

**Fecha:** 4 de diciembre de 2026.

**Prompt:** se entregó el enunciado de la Evaluación 4 y el diagrama de arquitectura, con la instrucción "tengo que seguir ahora con esto".

**Apoyo recibido:**

| Área | Qué propuso o generó la IA |
|---|---|
| Autenticación | JWT con `djangorestframework-simplejwt`: acceso de 15 minutos, renovación de 8 horas con rotación y lista negra, cierre de sesión |
| Contraseñas | Argon2id como algoritmo principal de Django |
| Frontend | Aplicación separada en HTML, CSS y JavaScript que consume la API con JWT |
| RDS | Conexión con TLS `verify-full`, usuario propio de la aplicación, cifrado en reposo y respaldos |
| S3 | Bucket privado con cifrado, versionado, política solo HTTPS y URL prefirmadas |
| API Gateway | HTTP API con límites por ruta y cabecera secreta hacia el backend |
| Monitoreo y respaldos | Alarmas de CloudWatch con SNS, panel y Lambda programada cada 7 horas |
| Pruebas | Pruebas de JWT, hashing, bloqueo del acceso directo, CORS y S3 simulado |

**Errores que las pruebas de la IA encontraron y corrigieron:**

- Crear una herramienta con un código repetido en minúsculas provocaba un error 500, porque la unicidad se revisaba antes de pasar el código a mayúsculas. Ahora responde 400.
- En el frontend, cada vista volvía a registrar sus eventos y un clic ejecutaba la acción varias veces.

## Recomendaciones de la IA contrastadas con documentación oficial

Completa la columna "Mi decisión" con tus palabras.

| # | Recomendación de la IA | Documentación consultada | Decisión |
|---|---|---|---|
| 1 | Usar Argon2 como primer hasher de Django | [Django: Password management](https://docs.djangoproject.com/en/5.2/topics/auth/passwords/) y [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), que recomiendan Argon2id | Aplicada |
| 2 | Conectar a RDS con `sslmode=verify-full` y el certificado de AWS | [Amazon RDS: Using SSL/TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html) | Aplicada |
| 3 | Activar el cifrado de RDS al crear la instancia | [Amazon RDS: Encrypting resources](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html): no se puede activar después en la misma instancia | Aplicada |
| 4 | Bucket con Block Public Access y URL prefirmadas | [Amazon S3: Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html) y [URL prefirmadas](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ShareObjectPreSignedURL.html) | Aplicada |
| 5 | HTTP API en vez de REST API | [Choosing between REST APIs and HTTP APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-vs-rest.html) | Aplicada; se acepta no tener WAF ni API keys |
| 6 | Límite de solicitudes por ruta | [Throttling requests to your HTTP API](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html) | Aplicada |
| 7 | Rotar y poner en lista negra los JWT de renovación | [Simple JWT: Settings](https://django-rest-framework-simplejwt.readthedocs.io/en/latest/settings.html) | Aplicada |
| 8 | Poner AWS WAF delante de la API | La documentación de AWS WAF no admite HTTP APIs | Descartada |

## Consultas posteriores

```
### Consulta N: tema
Fecha:
Prompt:
Apoyo recibido:
Qué usé o cambié:
```

## Revisión del estudiante

- Revisión del código:
- Cambios realizados:
- Hallazgo de SonarQube corregido:
- Despliegue en AWS Academy:
