"""Respaldo de RDS cada 7 horas (ampliación de la actividad 8).

RDS no permite programar sus respaldos automáticos cada 7 horas: hace uno al día, dentro de su
ventana, y guarda los registros de transacciones para recuperar a cualquier segundo (PITR).
Esta función la invoca una regla de EventBridge con rate(7 hours): crea un snapshot manual,
conserva los más recientes y avisa por SNS.
"""
import datetime
import os

import boto3
from botocore.exceptions import ClientError

rds = boto3.client("rds")
sns = boto3.client("sns")

DB_ID = os.environ["DB_ID"]
TEMA = os.environ.get("SNS_TEMA", "")
CONSERVAR = int(os.environ.get("CONSERVAR", "4"))
PREFIJO = "buildcorp-7h-"


def avisar(asunto, mensaje):
    if TEMA:
        sns.publish(TopicArn=TEMA, Subject=asunto[:100], Message=mensaje)


def handler(event, context):
    nombre = PREFIJO + datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M")
    try:
        rds.create_db_snapshot(
            DBSnapshotIdentifier=nombre,
            DBInstanceIdentifier=DB_ID,
            Tags=[{"Key": "Proyecto", "Value": "buildcorp"}, {"Key": "Origen", "Value": "lambda-7h"}],
        )
    except ClientError as error:
        avisar("BuildCorp: falló el respaldo de 7 horas", f"No se pudo crear {nombre}: {error}")
        raise

    # Borra los snapshots de esta rutina más allá de los CONSERVAR más recientes.
    propios = [
        s for s in rds.describe_db_snapshots(DBInstanceIdentifier=DB_ID, SnapshotType="manual")["DBSnapshots"]
        if s["DBSnapshotIdentifier"].startswith(PREFIJO) and s["Status"] == "available"
    ]
    propios.sort(key=lambda s: s["SnapshotCreateTime"], reverse=True)
    borrados = []
    for snapshot in propios[CONSERVAR:]:
        rds.delete_db_snapshot(DBSnapshotIdentifier=snapshot["DBSnapshotIdentifier"])
        borrados.append(snapshot["DBSnapshotIdentifier"])

    mensaje = f"Snapshot {nombre} iniciado para {DB_ID}. Eliminados por antigüedad: {', '.join(borrados) or 'ninguno'}."
    avisar("BuildCorp: respaldo de 7 horas", mensaje)
    return {"snapshot": nombre, "eliminados": borrados}
