#!/usr/bin/env bash
# Cierra el puerto 22 de las dos EC2 cuando ya no necesites conectarte.
# Para volver a abrirlo: bash aws/09_cerrar_ssh.sh --abrir
source "$(dirname "$0")/comun.sh"
requiere SG_FRONTEND SG_BACKEND
regla='IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges=[{CidrIp=0.0.0.0/0}]'
for grupo in "$SG_FRONTEND" "$SG_BACKEND"; do
  if [ "${1:-}" = "--abrir" ]; then
    aws ec2 authorize-security-group-ingress --group-id "$grupo" --ip-permissions "$regla" >/dev/null 2>&1 || true
  else
    aws ec2 revoke-security-group-ingress --group-id "$grupo" --ip-permissions "$regla" >/dev/null 2>&1 || true
  fi
done
if [ "${1:-}" = "--abrir" ]; then echo "SSH abierto en frontend y backend."; else echo "SSH cerrado en frontend y backend."; fi
