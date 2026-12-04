#!/usr/bin/env bash
# Ejecuta esto si reinicias el laboratorio de AWS Academy y algo dejó de responder.
# Enciende lo que esté detenido y, si cambió la IP del backend, actualiza API Gateway.
source "$(dirname "$0")/comun.sh"
requiere BACKEND_ID FRONTEND_ID DB_ID

estado_db="$(aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].DBInstanceStatus' --output text)"
if [ "$estado_db" = "stopped" ]; then
  paso "Encendiendo RDS"
  aws rds start-db-instance --db-instance-identifier "$DB_ID" >/dev/null
  aws rds wait db-instance-available --db-instance-identifier "$DB_ID"
fi
paso "Encendiendo las EC2 si están detenidas"
aws ec2 start-instances --instance-ids "$BACKEND_ID" "$FRONTEND_ID" >/dev/null
aws ec2 wait instance-running --instance-ids "$BACKEND_ID" "$FRONTEND_ID"

ip_backend="$(aws ec2 describe-instances --instance-ids "$BACKEND_ID" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"
ip_frontend="$(aws ec2 describe-instances --instance-ids "$FRONTEND_ID" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"
if [ "$ip_backend" != "${BACKEND_IP:-}" ]; then
  echo "La IP del backend cambió de ${BACKEND_IP:-?} a $ip_backend. Actualizando API Gateway."
  guardar BACKEND_IP "$ip_backend"
  bash "$(dirname "$0")/05_api_gateway.sh" >/dev/null
fi
if [ "$ip_frontend" != "${FRONTEND_IP:-}" ]; then
  guardar FRONTEND_IP "$ip_frontend"
  echo "La IP del frontend cambió a $ip_frontend. En la EC2 backend ejecuta:"
  echo "  cd ~/buildcorp && sudo sed -i 's|^CORS_ALLOWED_ORIGINS=.*|CORS_ALLOWED_ORIGINS=http://$ip_frontend|' .env && sudo systemctl restart buildcorp"
  echo "y actualiza la IP en README.md."
fi
echo "Frontend: http://$ip_frontend/   API: $API_URL"
curl -s -m 10 -w '  (HTTP %{http_code})\n' "$API_URL/api/v1/salud" || true
