# Análisis de seguridad: SonarQube (SAST) y OWASP ZAP (DAST)

Ejecuta ambos sobre este proyecto y tu propio despliegue. Guarda los reportes y capturas para el informe.

## SonarQube: análisis estático del código

Revisa el código sin ejecutarlo: vulnerabilidades, *security hotspots*, errores y problemas de mantenibilidad.

### Opción A: SonarQube Cloud (sin instalar nada)

1. Entra a [sonarcloud.io](https://sonarcloud.io) con tu cuenta de GitHub.
2. Elige **Analyze new project** e importa tu repositorio. Es gratis para repositorios públicos.
3. Deja el análisis automático. En unos minutos verás el resultado en **Issues** y **Security Hotspots**.

### Opción B: SonarQube en tu computador con Docker

```powershell
docker run -d --name sonarqube -p 9000:9000 sonarqube:community
```

Abre http://localhost:9000 (usuario y clave iniciales `admin` / `admin`), crea un proyecto local con la clave `buildcorp` y genera un token. Luego, desde la carpeta del repositorio:

```powershell
docker run --rm -e SONAR_HOST_URL="http://host.docker.internal:9000" -e SONAR_TOKEN="TU_TOKEN" -v "${PWD}:/usr/src" sonarsource/sonar-scanner-cli
```

El archivo `sonar-project.properties` ya define qué se analiza: backend, frontend y scripts, sin migraciones ni pruebas.

### Qué registrar

- Captura del resumen: Quality Gate, vulnerabilidades, hotspots, bugs y code smells.
- Al menos un hallazgo real: qué regla lo detectó, en qué archivo y línea, por qué es un riesgo y cómo lo corregiste o por qué lo aceptas. Luego vuelve a analizar y captura el cambio.

## OWASP ZAP: análisis dinámico de la aplicación desplegada

Ataca la aplicación en ejecución desde fuera, como lo haría un navegador. El *baseline* solo observa las respuestas, sin enviar ataques, por eso es seguro para un entorno propio.

### Opción A: Docker

Desde la carpeta donde quieras guardar los reportes:

```powershell
docker run --rm -v "${PWD}:/zap/wrk:rw" -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://IP-DEL-FRONTEND/ -r zap-frontend.html
docker run --rm -v "${PWD}:/zap/wrk:rw" -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://TU-API.execute-api.us-east-1.amazonaws.com/api/v1/docs/ -r zap-api.html
```

### Opción B: aplicación de escritorio

1. Instala ZAP desde [zaproxy.org/download](https://www.zaproxy.org/download/).
2. Escribe la URL del frontend en la barra superior y usa **Attack > Spider** (clic derecho sobre el sitio). No uses *Active Scan*.
3. Revisa la pestaña **Alerts** y exporta el reporte en **Report > Generate Report**.

### Qué registrar

- El reporte HTML y una captura de la lista de alertas.
- El análisis de al menos una alerta: qué significa, si aplica de verdad a BuildCorp y qué harías.
- Si ZAP no encuentra alertas importantes, documenta igual la ejecución, su alcance (qué URL, qué modo) y el resultado.

Durante el escaneo de la API pueden aparecer respuestas `429`: es el rate limit de API Gateway frenando al escáner.

## Diferencias entre SAST y DAST

| | SAST (SonarQube) | DAST (ZAP) |
|---|---|---|
| Qué analiza | El código fuente, sin ejecutarlo | La aplicación en ejecución, por HTTP |
| Cuándo | Desde que se escribe el código | Cuando la aplicación está desplegada |
| Detecta | Secretos en el código, consultas inseguras, validaciones faltantes, código frágil | Cabeceras de seguridad faltantes, cookies inseguras, errores expuestos, configuración del servidor |
| Ventaja | Indica archivo y línea exactos | Ve lo que realmente expone el servidor, incluida la configuración de Nginx y AWS |
| Limitación | Falsos positivos; no ve la configuración del despliegue | No sabe en qué línea está el problema; solo prueba lo que alcanza a explorar |
