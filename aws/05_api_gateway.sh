#!/usr/bin/env bash
# shellcheck disable=SC2016  # $default, $context y las consultas JMESPath van literales.
# Paso 5. Amazon API Gateway (HTTP API) delante del backend.
#   Todo el tráfico de la API entra por aquí y tiene límites de solicitudes (throttling):
#     por defecto 10 por segundo con ráfaga de 20,
#     login (POST /api/v1/auth/token) y salud (GET /api/v1/salud): 2 por segundo con ráfaga de 5.
#   Cada solicitud llega al backend con una cabecera secreta; sin ella Django responde 403.
source "$(dirname "$0")/comun.sh"
requiere BACKEND_IP FRONTEND_IP DB_HOST S3_BUCKET

[ -n "${ORIGEN_SECRETO:-}" ] || guardar ORIGEN_SECRETO "$(aleatorio 32)"

API_ID="$(aws apigatewayv2 get-apis --query "Items[?Name=='buildcorp-api'].ApiId | [0]" --output text)"
if [ "$API_ID" = "None" ]; then
  paso "Creando la HTTP API"
  API_ID="$(aws apigatewayv2 create-api --name buildcorp-api --protocol-type HTTP \
    --description "BuildCorp: API REST de Django" --tags Proyecto=buildcorp --query ApiId --output text)"
fi
guardar API_ID "$API_ID"
API_URL="$(aws apigatewayv2 get-api --api-id "$API_ID" --query ApiEndpoint --output text)"
guardar API_URL "$API_URL"
guardar API_DOMINIO "${API_URL#https://}"

# Cabeceras que API Gateway agrega hacia el backend.
PARAMETROS="$(python3 - "$ORIGEN_SECRETO" <<'PY'
import json, sys
print(json.dumps({
    "overwrite:header.X-Origin-Verify": sys.argv[1],
    "overwrite:header.X-BC-Host": "$context.domainName",
    "overwrite:header.X-BC-Proto": "https",
    "overwrite:header.X-BC-Client-IP": "$context.identity.sourceIp",
}))
PY
)"

integracion() {
  local nombre="$1" metodo="$2" destino="$3" id
  id="$(aws apigatewayv2 get-integrations --api-id "$API_ID" --query "Items[?Description=='$nombre'].IntegrationId | [0]" --output text)"
  if [ "$id" = "None" ]; then
    id="$(aws apigatewayv2 create-integration --api-id "$API_ID" --description "$nombre" \
      --integration-type HTTP_PROXY --integration-method "$metodo" --integration-uri "$destino" \
      --payload-format-version 1.0 --timeout-in-millis 29000 --request-parameters "$PARAMETROS" \
      --query IntegrationId --output text)"
  else
    aws apigatewayv2 update-integration --api-id "$API_ID" --integration-id "$id" \
      --integration-uri "$destino" --request-parameters "$PARAMETROS" >/dev/null
  fi
  echo "$id"
}

ruta() {
  local clave="$1" destino="$2" id
  id="$(aws apigatewayv2 get-routes --api-id "$API_ID" --query "Items[?RouteKey=='$clave'].RouteId | [0]" --output text)"
  if [ "$id" = "None" ]; then
    aws apigatewayv2 create-route --api-id "$API_ID" --route-key "$clave" --target "integrations/$destino" >/dev/null
  else
    aws apigatewayv2 update-route --api-id "$API_ID" --route-id "$id" --target "integrations/$destino" >/dev/null
  fi
}

paso "Conectando API Gateway con el backend en http://$BACKEND_IP"
GENERAL="$(integracion buildcorp-general ANY "http://$BACKEND_IP/{proxy}")"
RAIZ="$(integracion buildcorp-raiz ANY "http://$BACKEND_IP/")"
LOGIN="$(integracion buildcorp-login POST "http://$BACKEND_IP/api/v1/auth/token/")"
SALUD="$(integracion buildcorp-salud GET "http://$BACKEND_IP/api/v1/salud/")"
ruta 'ANY /{proxy+}' "$GENERAL"
ruta 'ANY /' "$RAIZ"
ruta 'POST /api/v1/auth/token' "$LOGIN"
ruta 'GET /api/v1/salud' "$SALUD"

paso "Configurando el límite de solicitudes y los registros de acceso"
LIMITES='{"POST /api/v1/auth/token":{"ThrottlingBurstLimit":5,"ThrottlingRateLimit":2},"GET /api/v1/salud":{"ThrottlingBurstLimit":5,"ThrottlingRateLimit":2}}'
GRUPO_LOGS=/aws/apigateway/buildcorp-api
aws logs create-log-group --log-group-name "$GRUPO_LOGS" 2>/dev/null || true
aws logs put-retention-policy --log-group-name "$GRUPO_LOGS" --retention-in-days 14 2>/dev/null || true
FORMATO='{"requestId":"$context.requestId","ip":"$context.identity.sourceIp","hora":"$context.requestTime","ruta":"$context.routeKey","metodo":"$context.httpMethod","path":"$context.path","estado":"$context.status","latencia":"$context.responseLatency","backend":"$context.integrationStatus","error":"$context.error.message"}'
LOGS="DestinationArn=arn:aws:logs:$AWS_DEFAULT_REGION:$CUENTA:log-group:$GRUPO_LOGS,Format=$FORMATO"

if aws apigatewayv2 get-stage --api-id "$API_ID" --stage-name '$default' >/dev/null 2>&1; then
  aws apigatewayv2 update-stage --api-id "$API_ID" --stage-name '$default' --auto-deploy \
    --default-route-settings ThrottlingBurstLimit=20,ThrottlingRateLimit=10 --route-settings "$LIMITES" >/dev/null
else
  aws apigatewayv2 create-stage --api-id "$API_ID" --stage-name '$default' --auto-deploy \
    --default-route-settings ThrottlingBurstLimit=20,ThrottlingRateLimit=10 --route-settings "$LIMITES" >/dev/null
fi
if ! aws apigatewayv2 update-stage --api-id "$API_ID" --stage-name '$default' --access-log-settings "$LOGS" >/dev/null 2>&1; then
  echo "Aviso: el laboratorio no permitió registros de acceso. El rate limit funciona igual."
fi

aws apigatewayv2 get-stage --api-id "$API_ID" --stage-name '$default' \
  --query '{Etapa:StageName, PorDefecto:DefaultRouteSettings, PorRuta:RouteSettings}' --output json
aws apigatewayv2 get-routes --api-id "$API_ID" --query 'Items[].RouteKey' --output table

cat <<TXT

API Gateway: $API_URL

Ahora instala las dos EC2. Conéctate a cada una (EC2 > Instancias > Conectar) y ejecuta:

1) En buildcorp-backend ($BACKEND_IP). Cuando lo pida, pega la contraseña maestra de RDS,
   que puedes ver en CloudShell con:  grep DB_MASTER_PASSWORD ~/buildcorp-aws.env

git clone https://github.com/USUARIO/REPOSITORIO buildcorp && cd buildcorp
sudo DB_HOST=$DB_HOST S3_BUCKET=$S3_BUCKET API_DOMINIO=${API_URL#https://} \\
  ORIGEN_SECRETO=$ORIGEN_SECRETO FRONTEND_ORIGEN=http://$FRONTEND_IP \\
  AWS_REGION=$AWS_DEFAULT_REGION bash deploy/install_backend.sh

2) En buildcorp-frontend ($FRONTEND_IP):

git clone https://github.com/USUARIO/REPOSITORIO buildcorp && cd buildcorp
sudo API_URL=$API_URL bash deploy/install_frontend.sh

Luego abre http://$FRONTEND_IP/ y sigue con: bash aws/06_monitoreo.sh TU-CORREO
TXT
