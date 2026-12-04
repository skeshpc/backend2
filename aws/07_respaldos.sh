#!/usr/bin/env bash
# Paso 7. Respaldos de RDS.
#   Automáticos: diarios dentro de la ventana 07:00-07:30 UTC, guardados 7 días, con recuperación
#   a un punto en el tiempo (PITR). Manual: un snapshot ahora, que queda hasta que lo borres.
# Uso: bash aws/07_respaldos.sh            (snapshot manual y estado de respaldos)
#      bash aws/07_respaldos.sh --lambda   (además, respaldo programado cada 7 horas)
source "$(dirname "$0")/comun.sh"
requiere DB_ID

paso "Configuración de respaldos automáticos"
aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].{
  DiasDeRetencion:BackupRetentionPeriod, Ventana:PreferredBackupWindow,
  RecuperableDesde:InstanceCreateTime, RecuperableHasta:LatestRestorableTime, CifradoEnReposo:StorageEncrypted}' --output table

paso "Creando un snapshot manual"
SNAPSHOT="buildcorp-manual-$(date -u +%Y%m%d-%H%M)"
aws rds create-db-snapshot --db-instance-identifier "$DB_ID" --db-snapshot-identifier "$SNAPSHOT" \
  --tags Key=Proyecto,Value=buildcorp >/dev/null
echo "Esperando que $SNAPSHOT termine (unos minutos)..."
aws rds wait db-snapshot-available --db-snapshot-identifier "$SNAPSHOT"
aws rds describe-db-snapshots --db-instance-identifier "$DB_ID" \
  --query 'DBSnapshots[].{Snapshot:DBSnapshotIdentifier,Tipo:SnapshotType,Estado:Status,Creado:SnapshotCreateTime,Cifrado:Encrypted}' \
  --output table

if [ "${1:-}" = "--lambda" ]; then
  paso "Programando un respaldo cada 7 horas con EventBridge y Lambda"
  ROL="arn:aws:iam::$CUENTA:role/LabRole"
  ( cd "$(dirname "$0")" && rm -f /tmp/respaldo.zip && zip -q /tmp/respaldo.zip lambda_respaldo.py )
  VARIABLES="Variables={DB_ID=$DB_ID,SNS_TEMA=${SNS_TEMA:-},CONSERVAR=4}"
  if aws lambda get-function --function-name buildcorp-respaldo-7h >/dev/null 2>&1; then
    aws lambda update-function-code --function-name buildcorp-respaldo-7h --zip-file fileb:///tmp/respaldo.zip >/dev/null
    aws lambda wait function-updated --function-name buildcorp-respaldo-7h
    aws lambda update-function-configuration --function-name buildcorp-respaldo-7h --environment "$VARIABLES" >/dev/null
  else
    aws lambda create-function --function-name buildcorp-respaldo-7h --runtime python3.12 \
      --role "$ROL" --handler lambda_respaldo.handler --timeout 60 \
      --zip-file fileb:///tmp/respaldo.zip --environment "$VARIABLES" --tags Proyecto=buildcorp >/dev/null
  fi
  aws lambda wait function-active-v2 --function-name buildcorp-respaldo-7h
  FUNCION="$(aws lambda get-function --function-name buildcorp-respaldo-7h --query Configuration.FunctionArn --output text)"
  REGLA="$(aws events put-rule --name buildcorp-respaldo-7h --schedule-expression 'rate(7 hours)' \
    --description 'Snapshot de RDS cada 7 horas' --query RuleArn --output text)"
  aws lambda add-permission --function-name buildcorp-respaldo-7h --statement-id eventbridge-7h \
    --action lambda:InvokeFunction --principal events.amazonaws.com --source-arn "$REGLA" >/dev/null 2>&1 || true
  aws events put-targets --rule buildcorp-respaldo-7h --targets "Id=lambda,Arn=$FUNCION" >/dev/null
  echo "Probando la función una vez:"
  aws lambda invoke --function-name buildcorp-respaldo-7h /tmp/respuesta.json >/dev/null && cat /tmp/respuesta.json && echo
  aws events describe-rule --name buildcorp-respaldo-7h --query '{Regla:Name,Programacion:ScheduleExpression,Estado:State}' --output table
fi

cat <<TXT

Alternativas de recuperación:
  Punto en el tiempo (PITR): aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier $DB_ID \\
      --target-db-instance-identifier buildcorp-db-restaurada --restore-time AAAA-MM-DDTHH:MM:SSZ
  Desde un snapshot:          aws rds restore-db-instance-from-db-snapshot --db-instance-identifier buildcorp-db-restaurada \\
      --db-snapshot-identifier $SNAPSHOT
Ambas crean una instancia nueva; luego se cambia DB_HOST en el backend.
TXT
