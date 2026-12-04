#!/usr/bin/env bash
# shellcheck disable=SC2016  # $default, $context y las consultas JMESPath van literales.
# Paso 4. Dos EC2 con Ubuntu 24.04: una para el frontend y otra para el backend.
#   Ambas usan LabInstanceProfile: el backend accede a S3 con un rol IAM, sin claves guardadas.
#   IMDSv2 obligatorio y una IP elástica para cada una, así la IP no cambia al reiniciar el laboratorio.
source "$(dirname "$0")/comun.sh"
requiere SG_FRONTEND SG_BACKEND

AMI_ID="$(aws ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query Parameter.Value --output text)"

crear() {
  local nombre="$1" grupo="$2" id
  id="$(aws ec2 describe-instances --filters Name=tag:Name,Values="$nombre" Name=instance-state-name,Values=pending,running,stopping,stopped \
    --query 'Reservations[0].Instances[0].InstanceId' --output text)"
  if [ "$id" = "None" ]; then
    id="$(aws ec2 run-instances --image-id "$AMI_ID" --instance-type t3.micro --key-name vockey \
      --security-group-ids "$grupo" --iam-instance-profile Name=LabInstanceProfile \
      --metadata-options HttpTokens=required,HttpEndpoint=enabled \
      --block-device-mappings '[{"DeviceName":"/dev/sda1","Ebs":{"VolumeSize":16,"VolumeType":"gp3","Encrypted":true}}]' \
      --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$nombre},{Key=Proyecto,Value=buildcorp}]" \
      --query 'Instances[0].InstanceId' --output text)"
  fi
  echo "$id"
}

ip_fija() {
  local instancia="$1" ip asignacion
  ip="$(aws ec2 describe-addresses --filters Name=instance-id,Values="$instancia" --query 'Addresses[0].PublicIp' --output text)"
  if [ "$ip" = "None" ]; then
    if asignacion="$(aws ec2 allocate-address --domain vpc --query AllocationId --output text 2>/dev/null)"; then
      aws ec2 associate-address --instance-id "$instancia" --allocation-id "$asignacion" >/dev/null
      ip="$(aws ec2 describe-addresses --allocation-ids "$asignacion" --query 'Addresses[0].PublicIp' --output text)"
    else
      echo "Aviso: el laboratorio no permitió una IP elástica. Si reinicias, ejecuta aws/08_tras_reinicio.sh." >&2
      ip="$(aws ec2 describe-instances --instance-ids "$instancia" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)"
    fi
  fi
  echo "$ip"
}

paso "Creando las instancias"
BACKEND_ID="$(crear buildcorp-backend "$SG_BACKEND")"
FRONTEND_ID="$(crear buildcorp-frontend "$SG_FRONTEND")"
guardar BACKEND_ID "$BACKEND_ID"
guardar FRONTEND_ID "$FRONTEND_ID"
aws ec2 wait instance-running --instance-ids "$BACKEND_ID" "$FRONTEND_ID"

paso "Asignando IP fijas"
guardar BACKEND_IP "$(ip_fija "$BACKEND_ID")"
guardar FRONTEND_IP "$(ip_fija "$FRONTEND_ID")"

aws ec2 describe-instances --instance-ids "$BACKEND_ID" "$FRONTEND_ID" --query 'Reservations[].Instances[].{
  Nombre:Tags[?Key==`Name`]|[0].Value, Id:InstanceId, Tipo:InstanceType, IP:PublicIpAddress,
  Rol:IamInstanceProfile.Arn, IMDSv2:MetadataOptions.HttpTokens}' --output table
echo "Listo. Sigue con: bash aws/05_api_gateway.sh"
