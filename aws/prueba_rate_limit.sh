#!/usr/bin/env bash
# Evidencia del rate limit de API Gateway y del bloqueo del acceso directo a la EC2.
source "$(dirname "$0")/comun.sh"
requiere API_URL BACKEND_IP

URL="$API_URL/api/v1/salud"
paso "1. Una solicitud normal a $URL"
curl -s -w '\nHTTP %{http_code}\n' "$URL"

paso "2. 60 solicitudes en paralelo (límite de la ruta: 2 por segundo, ráfaga de 5)"
seq 60 | xargs -P 30 -I{} curl -s -o /dev/null -w '%{http_code}\n' "$URL" | sort | uniq -c | \
  awk '{printf "  %s respuestas HTTP %s%s\n", $1, $2, ($2==429 ? " (Too Many Requests: frenadas por API Gateway)" : "")}'
echo "Respuesta de una solicitud frenada:"
for _ in $(seq 30); do
  cuerpo="$(curl -s -w ' HTTP %{http_code}' "$URL")"
  case "$cuerpo" in *429*) echo "  $cuerpo"; break ;; esac
done

paso "3. Intentos de ingreso seguidos con una contraseña falsa"
seq 20 | xargs -P 10 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API_URL/api/v1/auth/token" \
  -H 'Content-Type: application/json' -d '{"username":"prueba","password":"incorrecta"}' | sort | uniq -c | \
  awk '{printf "  %s respuestas HTTP %s\n", $1, $2}'
echo "  401 = credenciales rechazadas por Django; 429 = frenadas por API Gateway o por Django."

paso "4. Acceso directo a la EC2 backend, saltándose API Gateway"
curl -s -m 10 -w '\nHTTP %{http_code}\n' "http://$BACKEND_IP/api/v1/salud/" || echo "Sin respuesta"
