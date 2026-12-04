#!/usr/bin/env bash
# shellcheck disable=SC2016  # $default, $context y las consultas JMESPath van literales.
# Paso 6. Monitoreo con Amazon CloudWatch y avisos por correo con Amazon SNS.
# Uso: bash aws/06_monitoreo.sh tu-correo@ejemplo.com
source "$(dirname "$0")/comun.sh"
requiere BACKEND_ID FRONTEND_ID DB_ID API_ID
CORREO="${1:-}"

paso "Tema SNS para las alarmas"
TEMA="$(aws sns create-topic --name buildcorp-alertas --tags Key=Proyecto,Value=buildcorp --query TopicArn --output text)"
guardar SNS_TEMA "$TEMA"
if [ -n "$CORREO" ]; then
  aws sns subscribe --topic-arn "$TEMA" --protocol email --notification-endpoint "$CORREO" >/dev/null
  echo "Revisa $CORREO y confirma la suscripción (Confirm subscription), o no llegarán los avisos."
fi

alarma() {
  aws cloudwatch put-metric-alarm --alarm-actions "$TEMA" --ok-actions "$TEMA" --treat-missing-data notBreaching "$@"
}

paso "Creando alarmas"
alarma --alarm-name buildcorp-backend-cpu-alta \
  --alarm-description "CPU de la EC2 backend sobre 70 % durante 10 minutos" \
  --namespace AWS/EC2 --metric-name CPUUtilization --dimensions Name=InstanceId,Value="$BACKEND_ID" \
  --statistic Average --period 300 --evaluation-periods 2 --threshold 70 --comparison-operator GreaterThanThreshold
alarma --alarm-name buildcorp-backend-caida \
  --alarm-description "La EC2 backend falla la comprobación de estado" \
  --namespace AWS/EC2 --metric-name StatusCheckFailed --dimensions Name=InstanceId,Value="$BACKEND_ID" \
  --statistic Maximum --period 60 --evaluation-periods 2 --threshold 1 --comparison-operator GreaterThanOrEqualToThreshold
alarma --alarm-name buildcorp-rds-cpu-alta \
  --alarm-description "CPU de RDS sobre 80 % durante 10 minutos" \
  --namespace AWS/RDS --metric-name CPUUtilization --dimensions Name=DBInstanceIdentifier,Value="$DB_ID" \
  --statistic Average --period 300 --evaluation-periods 2 --threshold 80 --comparison-operator GreaterThanThreshold
alarma --alarm-name buildcorp-rds-poco-espacio \
  --alarm-description "Quedan menos de 2 GB libres en RDS" \
  --namespace AWS/RDS --metric-name FreeStorageSpace --dimensions Name=DBInstanceIdentifier,Value="$DB_ID" \
  --statistic Minimum --period 300 --evaluation-periods 1 --threshold 2000000000 --comparison-operator LessThanThreshold
alarma --alarm-name buildcorp-api-errores-5xx \
  --alarm-description "API Gateway devuelve más de 5 errores 5xx en 5 minutos" \
  --namespace AWS/ApiGateway --metric-name 5xx --dimensions Name=ApiId,Value="$API_ID" Name=Stage,Value='$default' \
  --statistic Sum --period 300 --evaluation-periods 1 --threshold 5 --comparison-operator GreaterThanThreshold

paso "Creando el panel buildcorp en CloudWatch"
python3 - "$AWS_DEFAULT_REGION" "$CUENTA" "$BACKEND_ID" "$FRONTEND_ID" "$DB_ID" "$API_ID" > /tmp/panel.json <<'PY'
import json, sys
region, cuenta, backend, frontend, db, api = sys.argv[1:]
alarmas = ["buildcorp-backend-cpu-alta", "buildcorp-backend-caida", "buildcorp-rds-cpu-alta",
           "buildcorp-rds-poco-espacio", "buildcorp-api-errores-5xx"]
def grafico(titulo, metricas, x, y):
    return {"type": "metric", "x": x, "y": y, "width": 12, "height": 6,
            "properties": {"title": titulo, "region": region, "metrics": metricas, "stat": "Average", "period": 300}}
print(json.dumps({"widgets": [
    grafico("EC2: CPUUtilization (%)", [["AWS/EC2", "CPUUtilization", "InstanceId", backend, {"label": "backend"}],
                                       ["AWS/EC2", "CPUUtilization", "InstanceId", frontend, {"label": "frontend"}]], 0, 0),
    grafico("EC2 backend: red (bytes)", [["AWS/EC2", "NetworkIn", "InstanceId", backend], ["AWS/EC2", "NetworkOut", "InstanceId", backend]], 12, 0),
    grafico("RDS: CPU y conexiones", [["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", db],
                                      ["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", db, {"yAxis": "right"}]], 0, 6),
    grafico("RDS: espacio libre (bytes)", [["AWS/RDS", "FreeStorageSpace", "DBInstanceIdentifier", db]], 12, 6),
    {"type": "metric", "x": 0, "y": 12, "width": 24, "height": 6, "properties": {
        "title": "API Gateway: solicitudes y errores", "region": region, "stat": "Sum", "period": 60,
        "metrics": [["AWS/ApiGateway", "Count", "ApiId", api, "Stage", "$default"],
                    ["AWS/ApiGateway", "4xx", "ApiId", api, "Stage", "$default"],
                    ["AWS/ApiGateway", "5xx", "ApiId", api, "Stage", "$default"]]}},
    {"type": "alarm", "x": 0, "y": 18, "width": 24, "height": 4, "properties": {"title": "Alarmas", "alarms": [
        f"arn:aws:cloudwatch:{region}:{cuenta}:alarm:{n}" for n in alarmas]}},
]}))
PY
aws cloudwatch put-dashboard --dashboard-name buildcorp --dashboard-body file:///tmp/panel.json >/dev/null

aws cloudwatch describe-alarms --alarm-name-prefix buildcorp- \
  --query 'MetricAlarms[].{Alarma:AlarmName,Metrica:MetricName,Umbral:Threshold,Estado:StateValue}' --output table
echo "Panel: CloudWatch > Paneles > buildcorp."
echo "Listo. Sigue con: bash aws/07_respaldos.sh"
