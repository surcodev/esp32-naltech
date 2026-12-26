"""Servidor web: dashboard de 5 KPIs que lee directo de SQL Server.

La maquina (telemetria, fallas, produccion) la simula Optix y escribe a SQL
por ODBC. Aqui solo leemos: cada ~1 s consultamos la ultima fila de Produccion
(acumuladores del turno) y de Telemetria, calculamos los 5 KPIs y los emitimos
por WebSocket a los navegadores. Ya NO ingiere datos ni dibuja la maquina.

Si no hay SQL Server disponible, el dashboard sigue arriba y muestra "sin datos".
"""
from __future__ import annotations

import asyncio
import contextlib
import datetime as dt
import json
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

import config
import db

FRONTEND = Path(__file__).resolve().parent.parent / "frontend"

app = FastAPI(title="Demo Naltech - Dashboard")

ultimo: dict = {}


class Clientes:
    def __init__(self) -> None:
        self.activos: set[WebSocket] = set()

    async def conectar(self, ws: WebSocket) -> None:
        await ws.accept()
        self.activos.add(ws)

    def salir(self, ws: WebSocket) -> None:
        self.activos.discard(ws)

    async def enviar(self, data: str) -> None:
        for ws in list(self.activos):
            try:
                await ws.send_text(data)
            except Exception:  # noqa: BLE001
                self.salir(ws)


clientes = Clientes()


def _div(a: float, b: float) -> float:
    return a / b if b else 0.0


# Optix guarda los motivos sin tildes; aqui solo se corrige como se muestran.
TILDES = {
    "Vibracion excesiva": "Vibración excesiva",
    "Baja alimentacion (tolva vacia)": "Baja alimentación (tolva vacía)",
}
SENSORES = ("rpm", "temp_c", "amperaje", "vibracion", "presion", "flujo_tnh")


def _kpis(prod: dict) -> dict:
    """KPIs a partir de acumuladores (del turno o de un minuto).

    tn_teoricas crece tambien con la maquina parada. El rendimiento se mide solo contra
    el tiempo operado; si no, cada parada se descontaria dos veces en el OEE.
    """
    disp = _div(prod["min_planificados"] - prod["min_parada"], prod["min_planificados"])
    rend = _div(prod["tn_producidas"], prod["tn_teoricas"] * disp)
    cal = _div(prod["tn_conformes"], prod["tn_producidas"])
    return {
        "disponibilidad": disp,
        "rendimiento": rend,
        "calidad": cal,
        "oee": disp * rend * cal,
        "cumplimiento": _div(prod["tn_producidas"], prod["tn_plan"]),
    }


def _perdidas_kg(p: dict, k: dict) -> dict:
    """Kilos que se dejaron de producir (o salieron no conformes) por componente del OEE."""
    operado = p["tn_teoricas"] * k["disponibilidad"]
    return {
        "disponibilidad": (p["tn_teoricas"] - operado) * 1000,
        "rendimiento": max(0.0, operado - p["tn_producidas"]) * 1000,
        "calidad": (p["tn_producidas"] - p["tn_conformes"]) * 1000,
    }


def _minuto(f: dict) -> dict:
    """Un punto de los graficos. kg/min sobre tiempo planificado: vale con minutos a medias."""
    return {
        "hora": f["minuto"].strftime("%H:%M"),
        "kg_min": _div(f["tn_producidas"], f["min_planificados"]) * 1000,
        "plan_kg_min": _div(f["tn_plan"], f["min_planificados"]) * 1000,
        **_kpis(f),
    }


def _falla(q: dict, inicio_turno: dt.datetime | None) -> dict:
    if q["ts_fin"]:
        estado = "cerrada"
    elif inicio_turno and q["ts_inicio"] < inicio_turno:
        estado = "sin cierre"   # Optix se detuvo con la falla activa
    else:
        estado = "activa"
    return {
        "inicio": q["ts_inicio"].strftime("%d/%m %H:%M:%S"),
        "motivo": TILDES.get(q["motivo"], q["motivo"]),
        "componente": q["componente"],
        "segundos": round(q["minutos"] * 60) if q["minutos"] is not None else None,
        "estado": estado,
    }


def _snapshot() -> dict:
    """Lee SQL (bloqueante) y arma el snapshot para el dashboard."""
    tel = db.leer_ultima_telemetria()
    prod = db.leer_ultima_produccion()
    snap: dict = {"db_ok": db.DB_OK, "metas": config.METAS, "telemetria": None, "kpis": None}
    inicio = None
    if tel:
        snap["ts"] = tel["ts"].isoformat(timespec="seconds")
        snap["seg_sin_datos"] = max(0, round((dt.datetime.now() - tel["ts"]).total_seconds()))
        snap["telemetria"] = {k: tel[k] for k in (*SENSORES, "estado")}
        ultimas = db.leer_sensores()
        snap["historia"] = {k: [f[k] for f in ultimas] for k in SENSORES}
    if prod:
        p = {k: v or 0.0 for k, v in prod.items() if k != "ts"}
        inicio = prod["ts"] - dt.timedelta(minutes=p["min_planificados"], seconds=2)
        snap["inicio"] = inicio.strftime("%H:%M")
        snap["produccion"] = p
        snap["kpis"] = _kpis(p)
        snap["perdidas"] = _perdidas_kg(p, snap["kpis"])
    snap["minutos"] = [_minuto(f) for f in db.leer_por_minuto()]
    snap["fallas"] = [_falla(q, inicio) for q in db.leer_paradas()]
    return snap


async def _bucle() -> None:
    """Consulta SQL cada TICK_SEG y difunde el snapshot a los navegadores."""
    global ultimo
    while True:
        try:
            snap = await asyncio.to_thread(_snapshot)
            ultimo = snap
            await clientes.enviar(json.dumps(snap))
        except Exception as e:  # noqa: BLE001
            print(f"[web] error en bucle: {e}")
        await asyncio.sleep(config.TICK_SEG)


@app.on_event("startup")
async def _arrancar() -> None:
    db.iniciar()  # abre conexion (y crea tablas si faltan) solo para lectura
    app.state.tarea = asyncio.create_task(_bucle())


@app.on_event("shutdown")
async def _parar() -> None:
    tarea = getattr(app.state, "tarea", None)
    if tarea:
        tarea.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await tarea


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(FRONTEND / "index.html")


@app.get("/api/estado")
async def estado() -> dict:
    return ultimo or {"esperando": True}


@app.websocket("/ws")
async def ws(ws: WebSocket) -> None:
    await clientes.conectar(ws)
    try:
        if ultimo:
            await ws.send_text(json.dumps(ultimo))
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        clientes.salir(ws)


app.mount("/static", StaticFiles(directory=FRONTEND), name="static")
