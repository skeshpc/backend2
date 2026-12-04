#!/usr/bin/env bash
# Paso 3. Bucket S3 privado para las fotos de las herramientas.
#   Block Public Access completo, cifrado SSE-S3, versionado y política que exige HTTPS.
#   La aplicación entrega cada archivo con una URL prefirmada que vence en 5 minutos.
source "$(dirname "$0")/comun.sh"

if [ -z "${S3_BUCKET:-}" ]; then
  guardar S3_BUCKET "buildcorp-media-$CUENTA-$(python3 -c 'import secrets; print(secrets.token_hex(3))')"
fi

if ! aws s3api head-bucket --bucket "$S3_BUCKET" 2>/dev/null; then
  paso "Creando el bucket $S3_BUCKET"
  if [ "$AWS_DEFAULT_REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$S3_BUCKET" >/dev/null
  else
    aws s3api create-bucket --bucket "$S3_BUCKET" --create-bucket-configuration LocationConstraint="$AWS_DEFAULT_REGION" >/dev/null
  fi
fi

paso "Bloqueando todo acceso público"
aws s3api put-public-access-block --bucket "$S3_BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

paso "Activando cifrado en reposo SSE-S3 y versionado"
aws s3api put-bucket-encryption --bucket "$S3_BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"},"BucketKeyEnabled":true}]}'
aws s3api put-bucket-versioning --bucket "$S3_BUCKET" --versioning-configuration Status=Enabled
aws s3api put-bucket-lifecycle-configuration --bucket "$S3_BUCKET" --lifecycle-configuration \
  '{"Rules":[{"ID":"borrar-versiones-antiguas","Status":"Enabled","Filter":{"Prefix":""},"NoncurrentVersionExpiration":{"NoncurrentDays":30}}]}'

paso "Política del bucket: rechaza cualquier acceso sin HTTPS"
cat > /tmp/politica-bucket.json <<JSON
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "SoloHTTPS",
    "Effect": "Deny",
    "Principal": "*",
    "Action": "s3:*",
    "Resource": ["arn:aws:s3:::$S3_BUCKET", "arn:aws:s3:::$S3_BUCKET/*"],
    "Condition": {"Bool": {"aws:SecureTransport": "false"}}
  }]
}
JSON
aws s3api put-bucket-policy --bucket "$S3_BUCKET" --policy file:///tmp/politica-bucket.json

echo
echo "Bucket: $S3_BUCKET"
aws s3api get-public-access-block --bucket "$S3_BUCKET" --output table
aws s3api get-bucket-encryption --bucket "$S3_BUCKET" --output table
aws s3api get-bucket-versioning --bucket "$S3_BUCKET" --output table
echo "Listo. Sigue con: bash aws/04_ec2.sh"
