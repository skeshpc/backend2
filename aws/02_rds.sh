#!/usr/bin/env bash
# Paso 2. Base de datos PostgreSQL en Amazon RDS, separada de la EC2 del backend.
#   Cifrado en reposo (KMS) activado al crear: no se puede activar después sobre la misma instancia.
#   Sin acceso público, respaldos automáticos por 7 días y TLS obligatorio (rds.force_ssl en PG 15+).
#   La creación tarda entre 5 y 15 minutos.
source "$(dirname "$0")/comun.sh"
requiere SG_RDS

DB_ID=buildcorp-db
guardar DB_ID "$DB_ID"
guardar DB_MASTER_USER buildcorp_admin

existe="$(aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].DBInstanceStatus' --output text 2>/dev/null || echo no)"
if [ "$existe" = "no" ]; then
  paso "Creando la instancia RDS PostgreSQL cifrada"
  [ -n "${DB_MASTER_PASSWORD:-}" ] || guardar DB_MASTER_PASSWORD "$(aleatorio 24)"
  VERSION="$(aws rds describe-db-engine-versions --engine postgres --engine-version 16 --default-only \
    --query 'DBEngineVersions[0].EngineVersion' --output text 2>/dev/null || echo None)"
  opciones_version=()
  [ "$VERSION" != "None" ] && opciones_version=(--engine-version "$VERSION")
  aws rds create-db-instance \
    --db-instance-identifier "$DB_ID" \
    --engine postgres "${opciones_version[@]}" \
    --db-instance-class db.t3.micro \
    --allocated-storage 20 --storage-type gp2 \
    --master-username "$DB_MASTER_USER" \
    --master-user-password "$DB_MASTER_PASSWORD" \
    --vpc-security-group-ids "$SG_RDS" \
    --no-publicly-accessible \
    --storage-encrypted \
    --backup-retention-period 7 \
    --preferred-backup-window 07:00-07:30 \
    --preferred-maintenance-window sun:08:00-sun:08:30 \
    --copy-tags-to-snapshot \
    --no-multi-az \
    --tags Key=Proyecto,Value=buildcorp >/dev/null
else
  echo "La instancia $DB_ID ya existe (estado: $existe)."
fi

paso "Esperando que RDS quede disponible (puede tardar varios minutos)"
aws rds wait db-instance-available --db-instance-identifier "$DB_ID"
DB_HOST="$(aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].Endpoint.Address' --output text)"
guardar DB_HOST "$DB_HOST"

aws rds describe-db-instances --db-instance-identifier "$DB_ID" --query 'DBInstances[0].{
  Motor:Engine, Version:EngineVersion, Clase:DBInstanceClass, Endpoint:Endpoint.Address,
  Publica:PubliclyAccessible, CifradoEnReposo:StorageEncrypted, ClaveKMS:KmsKeyId,
  DiasDeRespaldo:BackupRetentionPeriod, VentanaRespaldo:PreferredBackupWindow}' --output table
echo "La contraseña maestra quedó en $ESTADO (solo tu usuario de CloudShell puede leerla)."
echo "Listo. Sigue con: bash aws/03_s3.sh"
