#!/usr/bin/env bash
# shellcheck disable=SC2016  # $default, $context y las consultas JMESPath van literales.
# Paso 1. Grupos de seguridad: cada capa acepta solo el tráfico que necesita.
#   frontend: HTTP (80) desde internet.
#   backend:  HTTP (80) para API Gateway. Django rechaza lo que no traiga su cabecera secreta.
#   rds:      PostgreSQL (5432) solo desde el grupo del backend. Nunca desde internet.
#   SSH (22) en las EC2 solo para instalar; ciérralo con 09_cerrar_ssh.sh al terminar.
source "$(dirname "$0")/comun.sh"

VPC_ID="$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)"
[ "$VPC_ID" != "None" ] || { echo "No hay una VPC por defecto en esta región." >&2; exit 1; }
guardar VPC_ID "$VPC_ID"

grupo() {
  local nombre="$1" descripcion="$2" id
  id="$(aws ec2 describe-security-groups --filters Name=group-name,Values="$nombre" Name=vpc-id,Values="$VPC_ID" \
    --query 'SecurityGroups[0].GroupId' --output text)"
  if [ "$id" = "None" ]; then
    id="$(aws ec2 create-security-group --group-name "$nombre" --description "$descripcion" --vpc-id "$VPC_ID" \
      --tag-specifications "ResourceType=security-group,Tags=[{Key=Name,Value=$nombre},{Key=Proyecto,Value=buildcorp}]" \
      --query GroupId --output text)"
  fi
  echo "$id"
}

permitir() {
  aws ec2 authorize-security-group-ingress --group-id "$1" --ip-permissions "$2" >/dev/null 2>&1 || true
}

paso "Creando grupos de seguridad"
SG_FRONTEND="$(grupo buildcorp-frontend-sg "BuildCorp frontend: HTTP publico")"
SG_BACKEND="$(grupo buildcorp-backend-sg "BuildCorp backend: HTTP para API Gateway")"
SG_RDS="$(grupo buildcorp-rds-sg "BuildCorp RDS: PostgreSQL solo desde el backend")"
guardar SG_FRONTEND "$SG_FRONTEND"
guardar SG_BACKEND "$SG_BACKEND"
guardar SG_RDS "$SG_RDS"

web='IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0,Description=HTTP}]'
ssh='IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=0.0.0.0/0,Description=SSH temporal para instalar}]'
permitir "$SG_FRONTEND" "$web"
permitir "$SG_FRONTEND" "$ssh"
permitir "$SG_BACKEND" "$web"
permitir "$SG_BACKEND" "$ssh"
permitir "$SG_RDS" "IpProtocol=tcp,FromPort=5432,ToPort=5432,UserIdGroupPairs=[{GroupId=$SG_BACKEND,Description=Solo el backend}]"

aws ec2 describe-security-groups --group-ids "$SG_FRONTEND" "$SG_BACKEND" "$SG_RDS" \
  --query 'SecurityGroups[].{Grupo:GroupName,Reglas:IpPermissions[].[FromPort,IpRanges[].CidrIp|join(`,`,@),UserIdGroupPairs[].GroupId|join(`,`,@)]}' \
  --output table
echo "Listo. Sigue con: bash aws/02_rds.sh"
