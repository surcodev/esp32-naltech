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


def _kpis(prod: dict) -> dict:
    """5 KPIs a partir de los acumuladores de Produccion (mismas formulas que el simulador)."""
    disp = _div(prod["min_planificados"] - prod["min_parada"], prod["min_planificados"])
    rend = _div(prod["tn_producidas"], prod["tn_teoricas"])
    cal = _div(prod["tn_conformes"], prod["tn_producidas"])
    return {
        "disponibilidad": disp,
        "rendimiento": rend,
        "calidad": cal,
        "oee": disp * rend * cal,
        "cumplimiento": _div(prod["tn_producidas"], prod["tn_plan"]),
    }


def _snapshot() -> dict:
    """Lee SQL (bloqueante) y arma el snapshot para el dashboard."""
    tel = db.leer_ultima_telemetria()
    prod = db.leer_ultima_produccion()
    paradas = db.leer_paradas(10)

    snap: dict = {
        "db_ok": db.DB_OK,
        "metas": config.METAS,
        "telemetria": None,
        "kpis": None,
        "produccion": None,
        "paradas": [],
    }
    if tel:
        snap["ts"] = tel["ts"].isoformat(timespec="seconds") if tel.get("ts") else None
        snap["telemetria"] = {
            "rpm": tel["rpm"], "temp_c": tel["temp_c"], "amperaje": tel["amperaje"],
            "vibracion": tel["vibracion"], "presion": tel["presion"],
            "flujo_tnh": tel["flujo_tnh"], "estado": tel["estado"],
        }
    if prod:
        p = {k: (prod[k] or 0.0) for k in (
            "tn_producidas", "tn_teoricas", "tn_plan", "tn_conformes",
            "min_planificados", "min_parada")}
        snap["produccion"] = p
        snap["kpis"] = _kpis(p)
    snap["paradas"] = [
        {
            "inicio": q["ts_inicio"].isoformat(timespec="seconds") if q.get("ts_inicio") else None,
            "fin": q["ts_fin"].isoformat(timespec="seconds") if q.get("ts_fin") else None,
            "motivo": q["motivo"], "componente": q["componente"],
            "minutos": round(q["minutos"], 2) if q.get("minutos") is not None else None,
        }
        for q in paradas
    ]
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
