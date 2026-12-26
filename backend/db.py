"""Capa de acceso a SQL Server via ODBC (pyodbc).

- Crea la base de datos y las tablas si no existen.
- Inserta telemetria, produccion y paradas.
- Es tolerante a fallos: si no hay SQL Server disponible, la demo sigue
  corriendo en memoria y el dashboard funciona igual (DB_OK = False).
"""
from __future__ import annotations

import datetime as dt

import pyodbc

import config

DB_OK = False
_conn: pyodbc.Connection | None = None


def _cadena(base: str | None) -> str:
    partes = [f"DRIVER={{{config.SQL_DRIVER}}}", f"SERVER={config.SQL_SERVER}"]
    if base:
        partes.append(f"DATABASE={base}")
    if config.SQL_USER:
        partes.append(f"UID={config.SQL_USER}")
        partes.append(f"PWD={config.SQL_PWD}")
    else:
        partes.append("Trusted_Connection=yes")
    partes.append("TrustServerCertificate=yes")
    return ";".join(partes) + ";"


def _crear_base() -> None:
    """Conecta a 'master' y crea la base si falta."""
    con = pyodbc.connect(_cadena("master"), autocommit=True, timeout=5)
    try:
        cur = con.cursor()
        cur.execute(
            "IF DB_ID(?) IS NULL EXEC('CREATE DATABASE [' + ? + ']')",
            config.SQL_DB, config.SQL_DB,
        )
    finally:
        con.close()


_SCHEMA = """
IF OBJECT_ID('dbo.Telemetria','U') IS NULL
CREATE TABLE dbo.Telemetria(
    id BIGINT IDENTITY PRIMARY KEY,
    ts DATETIME2 NOT NULL,
    rpm FLOAT, temp_c FLOAT, amperaje FLOAT, vibracion FLOAT,
    presion FLOAT, flujo_tnh FLOAT, estado NVARCHAR(20)
);
IF OBJECT_ID('dbo.Produccion','U') IS NULL
CREATE TABLE dbo.Produccion(
    id BIGINT IDENTITY PRIMARY KEY,
    ts DATETIME2 NOT NULL,
    tn_producidas FLOAT, tn_teoricas FLOAT, tn_plan FLOAT, tn_conformes FLOAT,
    min_planificados FLOAT, min_parada FLOAT
);
IF OBJECT_ID('dbo.Paradas','U') IS NULL
CREATE TABLE dbo.Paradas(
    id BIGINT IDENTITY PRIMARY KEY,
    ts_inicio DATETIME2 NOT NULL,
    ts_fin DATETIME2 NULL,
    motivo NVARCHAR(80), componente NVARCHAR(80), minutos FLOAT NULL
);
"""


def iniciar() -> bool:
    """Prepara base + tablas y deja una conexion abierta. Devuelve DB_OK."""
    global _conn, DB_OK
    try:
        _crear_base()
        _conn = pyodbc.connect(_cadena(config.SQL_DB), autocommit=True, timeout=5)
        cur = _conn.cursor()
        for sentencia in _SCHEMA.split(";\n"):
            if sentencia.strip():
                cur.execute(sentencia)
        DB_OK = True
        print(f"[db] Conectado a SQL Server: {config.SQL_SERVER}/{config.SQL_DB}")
    except Exception as e:  # noqa: BLE001
        DB_OK = False
        print(f"[db] SIN SQL Server ({e}). La demo sigue en memoria.")
    return DB_OK


def insertar_telemetria(ts: dt.datetime, t: dict) -> None:
    if not DB_OK:
        return
    try:
        _conn.execute(
            "INSERT INTO dbo.Telemetria(ts,rpm,temp_c,amperaje,vibracion,presion,flujo_tnh,estado)"
            " VALUES(?,?,?,?,?,?,?,?)",
            ts, t["rpm"], t["temp_c"], t["amperaje"], t["vibracion"],
            t["presion"], t["flujo_tnh"], t["estado"],
        )
    except Exception as e:  # noqa: BLE001
        print(f"[db] error telemetria: {e}")


def insertar_produccion(ts: dt.datetime, p: dict) -> None:
    if not DB_OK:
        return
    try:
        _conn.execute(
            "INSERT INTO dbo.Produccion(ts,tn_producidas,tn_teoricas,tn_plan,tn_conformes,"
            "min_planificados,min_parada) VALUES(?,?,?,?,?,?,?)",
            ts, p["tn_producidas"], p["tn_teoricas"], p["tn_plan"], p["tn_conformes"],
            p["min_planificados"], p["min_parada"],
        )
    except Exception as e:  # noqa: BLE001
        print(f"[db] error produccion: {e}")


def abrir_parada(ts: dt.datetime, motivo: str, componente: str) -> int | None:
    if not DB_OK:
        return None
    try:
        cur = _conn.execute(
            "INSERT INTO dbo.Paradas(ts_inicio,motivo,componente) OUTPUT INSERTED.id VALUES(?,?,?)",
            ts, motivo, componente,
        )
        return int(cur.fetchone()[0])
    except Exception as e:  # noqa: BLE001
        print(f"[db] error abrir parada: {e}")
        return None


def cerrar_parada(parada_id: int | None, ts: dt.datetime, minutos: float) -> None:
    if not DB_OK or parada_id is None:
        return
    try:
        _conn.execute(
            "UPDATE dbo.Paradas SET ts_fin=?, minutos=? WHERE id=?",
            ts, minutos, parada_id,
        )
    except Exception as e:  # noqa: BLE001
        print(f"[db] error cerrar parada: {e}")


# ===================== Lectura (dashboard web) =====================
def _fila_dict(cur, fila) -> dict:
    cols = [c[0] for c in cur.description]
    return {c: v for c, v in zip(cols, fila)}


def leer_ultima_telemetria() -> dict | None:
    """Ultima fila de Telemetria (los sensores vivos de Optix)."""
    if not DB_OK:
        return None
    try:
        cur = _conn.execute(
            "SELECT TOP 1 ts,rpm,temp_c,amperaje,vibracion,presion,flujo_tnh,estado "
            "FROM dbo.Telemetria ORDER BY id DESC"
        )
        fila = cur.fetchone()
        return _fila_dict(cur, fila) if fila else None
    except Exception as e:  # noqa: BLE001
        print(f"[db] error leer telemetria: {e}")
        return None


def leer_ultima_produccion() -> dict | None:
    """Ultima fila de Produccion (acumuladores del turno para los KPIs)."""
    if not DB_OK:
        return None
    try:
        cur = _conn.execute(
            "SELECT TOP 1 ts,tn_producidas,tn_teoricas,tn_plan,tn_conformes,"
            "min_planificados,min_parada FROM dbo.Produccion ORDER BY id DESC"
        )
        fila = cur.fetchone()
        return _fila_dict(cur, fila) if fila else None
    except Exception as e:  # noqa: BLE001
        print(f"[db] error leer produccion: {e}")
        return None


def _filas(nombre: str, sql: str, *args) -> list[dict]:
    if not DB_OK:
        return []
    try:
        cur = _conn.execute(sql, *args)
        return [_fila_dict(cur, f) for f in cur.fetchall()]
    except Exception as e:  # noqa: BLE001
        print(f"[db] error leer {nombre}: {e}")
        return []


def leer_por_minuto() -> list[dict]:
    """Produccion de los ultimos 30 min, por minuto (diferencias entre acumuladores).

    Se filtra por id (clave primaria, una fila por segundo) para no recorrer la tabla.
    dmin <= 0 es un reinicio de acumuladores: esa diferencia no vale.
    """
    return _filas("por minuto", """
        WITH d AS (
            SELECT ts,
                   tn_producidas    - LAG(tn_producidas)    OVER (ORDER BY id) AS prod,
                   tn_teoricas      - LAG(tn_teoricas)      OVER (ORDER BY id) AS teor,
                   tn_plan          - LAG(tn_plan)          OVER (ORDER BY id) AS pl,
                   tn_conformes     - LAG(tn_conformes)     OVER (ORDER BY id) AS conf,
                   min_planificados - LAG(min_planificados) OVER (ORDER BY id) AS dmin,
                   min_parada       - LAG(min_parada)       OVER (ORDER BY id) AS par
            FROM dbo.Produccion
            WHERE id > (SELECT MAX(id) FROM dbo.Produccion) - 1801
        )
        SELECT DATEADD(minute, DATEDIFF(minute, 0, ts), 0) AS minuto,
               SUM(prod) AS tn_producidas, SUM(teor) AS tn_teoricas, SUM(pl) AS tn_plan,
               SUM(conf) AS tn_conformes, SUM(dmin) AS min_planificados, SUM(par) AS min_parada
        FROM d
        WHERE dmin > 0 AND ts > DATEADD(minute, -30, (SELECT MAX(ts) FROM d))
        GROUP BY DATEADD(minute, DATEDIFF(minute, 0, ts), 0)
        ORDER BY minuto""")


def leer_sensores(n: int = 60) -> list[dict]:
    """Ultimas n lecturas, de la mas antigua a la mas reciente (minigraficos)."""
    return _filas("sensores", """
        SELECT rpm,temp_c,amperaje,vibracion,presion,flujo_tnh FROM (
            SELECT TOP (?) * FROM dbo.Telemetria ORDER BY id DESC) t
        ORDER BY id""", n)


def leer_paradas(limite: int = 5) -> list[dict]:
    """Ultimas fallas registradas (abiertas y cerradas)."""
    return _filas("paradas", """
        SELECT TOP (?) ts_inicio,ts_fin,motivo,componente,minutos
        FROM dbo.Paradas ORDER BY id DESC""", limite)
