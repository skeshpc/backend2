#!/usr/bin/env bash
# Instala el frontend de BuildCorp en la EC2 frontend: Nginx sirviendo HTML, CSS y JavaScript.
# Uso: sudo API_URL=https://xxxx.execute-api.us-east-1.amazonaws.com bash deploy/install_frontend.sh
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Ejecuta este script con sudo." >&2
  exit 1
fi
: "${API_URL:?Falta API_URL (URL de API Gateway, con https://)}"
API_URL="${API_URL%/}"

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESTINO=/var/www/buildcorp

echo "==> Instalando Nginx"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y -q
apt-get install -y -q nginx curl

echo "==> Copiando el frontend"
rm -rf "$DESTINO"
mkdir -p "$DESTINO"
cp -r "$APP_DIR/frontend/." "$DESTINO/"
cat > "$DESTINO/config.js" <<JS
// Generado por deploy/install_frontend.sh
window.BUILDCORP_CONFIG = {
  API_URL: "$API_URL",
};
JS
chown -R www-data:www-data "$DESTINO"

echo "==> Configurando Nginx con cabeceras de seguridad"
sed "s|__API_URL__|$API_URL|g" "$APP_DIR/deploy/nginx-frontend.conf" > /etc/nginx/sites-available/buildcorp-frontend
ln -sf /etc/nginx/sites-available/buildcorp-frontend /etc/nginx/sites-enabled/buildcorp-frontend
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx

estado="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/ || true)"
echo "El frontend responde: $estado"
echo "Listo. Abre http://IP-PUBLICA-DEL-FRONTEND/ (con http://)."
