#!/usr/bin/env bash
# shellcheck disable=SC2016  # $default, $context y las consultas JMESPath van literales.
# Reúne la configuración de seguridad de cada servicio en evidencias-aws.txt, numerada como en el informe.
source "$(dirname "$0")/comun.sh"
SALIDA="$HOME/evidencias-aws.txt"
{
  echo "BuildCorp: evidencias de configuración AWS ($(date -u '+%Y-%m-%d %H:%M UTC'), cuenta $CUENTA, región $AWS_DEFAULT_REGION)"
  echo; echo "E1. Instancias EC2"
  aws ec2 describe-instances --filters Name=tag:Proyecto,Values=buildcorp Name=instance-state-name,Values=running \
    --query 'Reservations[].Instances[].{Nombre:Tags[?Key==`Name`]|[0].Value,Id:InstanceId,IP:PublicIpAddress,Rol:IamInstanceProfile.Arn,IMDSv2:MetadataOptions.HttpTokens}' --output table
  echo; echo "E2. Grupos de seguridad"
  aws ec2 describe-security-groups --group-ids "$SG_FRONTEND" "$SG_BACKEND" "$SG_RDS" \
    --query 'SecurityGroups[].{Grupo:GroupName,Puerto:IpPermissions[].FromPort|join(`,`,to_array(@[].to_string(@))),Origen:IpPermissions[].[IpRanges[].CidrIp,UserIdGroupPairs[].GroupId][]|[]|join(`,`,@)}' --output table
  echo; echo "E3. RDS PostgreSQL"
  aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].{Motor:Engine,Version:EngineVersion,Publica:PubliclyAccessible,CifradoEnReposo:StorageEncrypted,ClaveKMS:KmsKeyId,Retencion:BackupRetentionPeriod,Ventana:PreferredBackupWindow,GrupoSeguridad:VpcSecurityGroups[0].VpcSecurityGroupId,CA:CACertificateIdentifier}' --output table
  echo; echo "E4. Snapshots de RDS"
  aws rds describe-db-snapshots --db-instance-identifier "$DB_ID" --query 'DBSnapshots[].{Snapshot:DBSnapshotIdentifier,Tipo:SnapshotType,Estado:Status,Cifrado:Encrypted}' --output table
  echo; echo "E5. Bucket S3 $S3_BUCKET"
  aws s3api get-public-access-block --bucket "$S3_BUCKET" --output table
  aws s3api get-bucket-encryption --bucket "$S3_BUCKET" --output table
  aws s3api get-bucket-versioning --bucket "$S3_BUCKET" --output table
  aws s3api get-bucket-policy --bucket "$S3_BUCKET" --query Policy --output text | python3 -m json.tool
  aws s3api list-objects-v2 --bucket "$S3_BUCKET" --prefix media/ --query 'Contents[].{Archivo:Key,Bytes:Size}' --output table
  echo; echo "E6. API Gateway"
  aws apigatewayv2 get-api --api-id "$API_ID" --query '{Nombre:Name,Tipo:ProtocolType,URL:ApiEndpoint}' --output table
  aws apigatewayv2 get-routes --api-id "$API_ID" --query 'Items[].RouteKey' --output table
  aws apigatewayv2 get-stage --api-id "$API_ID" --stage-name '$default' --query '{PorDefecto:DefaultRouteSettings,PorRuta:RouteSettings}' --output json
  echo; echo "E7. CloudWatch y SNS"
  aws cloudwatch describe-alarms --alarm-name-prefix buildcorp- --query 'MetricAlarms[].{Alarma:AlarmName,Metrica:MetricName,Umbral:Threshold,Estado:StateValue,Accion:AlarmActions[0]}' --output table
  aws sns list-subscriptions-by-topic --topic-arn "$SNS_TEMA" --query 'Subscriptions[].{Protocolo:Protocol,Destino:Endpoint,Suscripcion:SubscriptionArn}' --output table 2>/dev/null || true
  echo; echo "E8. Respaldo programado cada 7 horas (ampliación)"
  aws events describe-rule --name buildcorp-respaldo-7h --query '{Regla:Name,Programacion:ScheduleExpression,Estado:State}' --output table 2>/dev/null || echo "No configurado."
} 2>&1 | tee "$SALIDA"
echo; echo "Guardado en $SALIDA"
