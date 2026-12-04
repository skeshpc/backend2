#!/usr/bin/env bash
# Instala el backend de BuildCorp (Django REST Framework) en la EC2 backend, con Ubuntu 24.04.
# La base de datos está en Amazon RDS y los archivos en S3. Se puede repetir sin perder datos.
#
# Uso (aws/05_api_gateway.sh imprime este comando con los valores listos):
#   sudo DB_HOST=... S3_BUCKET=... API_DOMINIO=... ORIGEN_SECRETO=... FRONTEND_ORIGEN=... \
#        bash deploy/install_backend.sh
# La primera vez pide la contraseña maestra de RDS, para crear el usuario de la aplicación.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Ejecuta este script con sudo." >&2
  exit 1
fi

: "${DB_HOST:?Falta DB_HOST (endpoint de RDS)}"
: "${S3_BUCKET:?Falta S3_BUCKET}"
: "${API_DOMINIO:?Falta API_DOMINIO (dominio de API Gateway, sin https://)}"
: "${ORIGEN_SECRETO:?Falta ORIGEN_SECRETO}"
: "${FRONTEND_ORIGEN:?Falta FRONTEND_ORIGEN (por ejemplo http://IP-DEL-FRONTEND)}"
AWS_REGION="${AWS_REGION:-us-east-1}"
DB_MASTER_USER="${DB_MASTER_USER:-buildcorp_admin}"

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_USER="${SUDO_USER:-ubuntu}"
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
ENV_FILE="$APP_DIR/.env"
CREDENCIALES="$APP_HOME/credenciales_buildcorp.txt"
CA_RDS="/etc/ssl/certs/rds-global-bundle.pem"
DB_NAME="buildcorp"
DB_APP_USER="buildcorp_app"

paso() { printf '\n==> %s\n' "$1"; }
aleatorio() { /usr/bin/python3 -c "import secrets; print(secrets.token_urlsafe($1))"; }
como_app() { sudo -u "$APP_USER" -H "$@"; }

# Escribe o reemplaza una línea CLAVE=valor en .env sin tocar las demás.
poner_env() {
  local clave="$1" valor="$2" resto
  resto="$(grep -v "^${clave}=" "$ENV_FILE" || true)"
  printf '%s\n%s=%s\n' "$resto" "$clave" "$valor" | sed '/^$/d' > "$ENV_FILE"
}

paso "Instalando paquetes del sistema"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y -q
apt-get install -y -q python3 python3-venv nginx curl postgresql-client

if [ "$(swapon --noheadings 2>/dev/null | wc -l)" -eq 0 ] && [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 2000000 ]; then
  paso "Creando 1 GB de memoria virtual"
  [ -f /swapfile ] || { fallocate -l 1G /swapfile; chmod 600 /swapfile; mkswap /swapfile; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

paso "Descargando el certificado de AWS para verificar a RDS por TLS"
curl -fsS -o "$CA_RDS" https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
chmod 644 "$CA_RDS"
export PGSSLMODE=verify-full PGSSLROOTCERT="$CA_RDS"

if [ ! -f "$ENV_FILE" ]; then
  paso "Creando la base de datos y el usuario de la aplicación en RDS"
  read -r -s -p "Contraseña maestra de RDS ($DB_MASTER_USER): " DB_MASTER_PASSWORD
  echo
  DB_APP_PASSWORD="$(aleatorio 24)"
  # La aplicación usa su propio usuario, dueño solo de su base: no usa la cuenta maestra.
  PGPASSWORD="$DB_MASTER_PASSWORD" psql -h "$DB_HOST" -U "$DB_MASTER_USER" -d postgres \
    -v ON_ERROR_STOP=1 -q -v app="$DB_APP_USER" -v clave="$DB_APP_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'app')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'app') \gexec
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'app', :'clave') \gexec
SELECT format('GRANT %I TO CURRENT_USER', :'app') \gexec
SQL
  if [ "$(PGPASSWORD="$DB_MASTER_PASSWORD" psql -h "$DB_HOST" -U "$DB_MASTER_USER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'")" != "1" ]; then
    PGPASSWORD="$DB_MASTER_PASSWORD" psql -h "$DB_HOST" -U "$DB_MASTER_USER" -d postgres -q \
      -c "CREATE DATABASE $DB_NAME OWNER $DB_APP_USER"
  fi
  PGPASSWORD="$DB_MASTER_PASSWORD" psql -h "$DB_HOST" -U "$DB_MASTER_USER" -d postgres -q \
    -c "REVOKE CONNECT ON DATABASE $DB_NAME FROM PUBLIC" -c "GRANT CONNECT ON DATABASE $DB_NAME TO $DB_APP_USER"
  unset DB_MASTER_PASSWORD

  umask 077
  cat > "$ENV_FILE" <<ENV
DEBUG=False
SECRET_KEY=$(aleatorio 50)
DB_NAME=$DB_NAME
DB_USER=$DB_APP_USER
DB_PASSWORD=$DB_APP_PASSWORD
DB_PORT=5432
DB_SSLMODE=verify-full
DB_SSLROOTCERT=$CA_RDS
USE_S3=True
AWS_URL_PREFIRMADA_SEGUNDOS=300
SESSION_COOKIE_SECURE=True
CSRF_COOKIE_SECURE=True
MORA_DIAS_GRACIA=0
RECARGO_MORA_PORCENTAJE=50
MANTENCION_AVISO_DIAS=7
ENV
  umask 022
fi

paso "Actualizando la configuración"
poner_env DB_HOST "$DB_HOST"
poner_env AWS_STORAGE_BUCKET_NAME "$S3_BUCKET"
poner_env AWS_S3_REGION_NAME "$AWS_REGION"
poner_env ORIGEN_SECRETO "$ORIGEN_SECRETO"
poner_env CORS_ALLOWED_ORIGINS "$FRONTEND_ORIGEN"
poner_env ALLOWED_HOSTS "$API_DOMINIO,127.0.0.1,localhost"
poner_env CSRF_TRUSTED_ORIGINS "https://$API_DOMINIO"
chown -R "$APP_USER":"$APP_USER" "$APP_DIR"
chmod 600 "$ENV_FILE"

paso "Instalando la aplicación"
como_app /usr/bin/python3 -m venv "$APP_DIR/.venv"
como_app "$APP_DIR/.venv/bin/pip" install --quiet --upgrade pip
como_app "$APP_DIR/.venv/bin/pip" install --quiet -r "$APP_DIR/requirements.txt"
cd "$APP_DIR"
como_app "$APP_DIR/.venv/bin/python" manage.py migrate --noinput
como_app "$APP_DIR/.venv/bin/python" manage.py collectstatic --noinput --verbosity 0

if [ ! -f "$CREDENCIALES" ]; then
  paso "Cargando usuarios y datos de ejemplo"
  CLAVE_DEMO="$(aleatorio 12)"
  DEMO_PASSWORD="$CLAVE_DEMO" como_app --preserve-env=DEMO_PASSWORD "$APP_DIR/.venv/bin/python" manage.py cargar_demo
  (umask 077; {
    echo "Contraseña de todos los usuarios de ejemplo: $CLAVE_DEMO"
    echo "Usuarios: admin, ana.admin, bruno.bodega, tania.tecnica, sergio.supervisor"
  } > "$CREDENCIALES")
  chown "$APP_USER":"$APP_USER" "$CREDENCIALES"
fi

paso "Instalando los servicios"
for archivo in buildcorp.service buildcorp-alertas.service buildcorp-alertas.timer; do
  sed -e "s|__APP_DIR__|$APP_DIR|g" -e "s|__APP_USER__|$APP_USER|g" "$APP_DIR/deploy/$archivo" > "/etc/systemd/system/$archivo"
done
cp "$APP_DIR/deploy/nginx-backend.conf" /etc/nginx/sites-available/buildcorp
ln -sf /etc/nginx/sites-available/buildcorp /etc/nginx/sites-enabled/buildcorp
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl daemon-reload
systemctl enable --now buildcorp-alertas.timer
systemctl enable buildcorp nginx
systemctl restart buildcorp nginx

paso "Comprobando"
estado="000"
for _ in $(seq 1 15); do
  estado="$(curl -s -o /dev/null -w '%{http_code}' -H "X-Origin-Verify: $ORIGEN_SECRETO" http://127.0.0.1/api/v1/salud/ || true)"
  [ "$estado" = "200" ] && break
  sleep 2
done
directo="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/api/v1/salud/ || true)"
if [ "$estado" != "200" ]; then
  echo "El backend respondió $estado. Revisa: sudo journalctl -u buildcorp -n 50" >&2
  exit 1
fi
echo "Con la cabecera de API Gateway: $estado. Sin ella (acceso directo): $directo."
como_app "$APP_DIR/.venv/bin/python" manage.py verificar_seguridad
echo
echo "Listo. La API se usa por https://$API_DOMINIO/api/v1/"
echo "Usuarios y contraseña en: $CREDENCIALES"
