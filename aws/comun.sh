#!/usr/bin/env bash
# Funciones compartidas por los scripts de AWS. Se ejecutan en AWS CloudShell.
# Los valores que crean (IDs, endpoints) se guardan en ~/buildcorp-aws.env para el paso siguiente.
set -euo pipefail

export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-us-east-1}"
export AWS_PAGER=""
ESTADO="$HOME/buildcorp-aws.env"
touch "$ESTADO"
chmod 600 "$ESTADO"
# shellcheck source=/dev/null
source "$ESTADO"

guardar() {
  local clave="$1" valor="$2"
  { grep -v "^${clave}=" "$ESTADO" || true; printf '%s=%q\n' "$clave" "$valor"; } > "$ESTADO.tmp"
  mv "$ESTADO.tmp" "$ESTADO"
  chmod 600 "$ESTADO"
  printf -v "$clave" '%s' "$valor"
  export "${clave?}"
}

paso() { printf '\n==> %s\n' "$1"; }
aleatorio() { python3 -c "import secrets; print(secrets.token_urlsafe($1))"; }
requiere() {
  local variable
  for variable in "$@"; do
    if [ -z "${!variable:-}" ]; then
      echo "Falta $variable. Ejecuta primero el script anterior." >&2
      exit 1
    fi
  done
}

CUENTA="$(aws sts get-caller-identity --query Account --output text)"
export CUENTA
