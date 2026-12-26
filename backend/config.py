"""Configuracion de la demo Naltech (lee .env)."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

# ---- Conexion SQL Server (ODBC) ----
SQL_DRIVER = os.getenv("SQL_DRIVER", "ODBC Driver 17 for SQL Server")
SQL_SERVER = os.getenv("SQL_SERVER", "localhost")
SQL_DB = os.getenv("SQL_DB", "NaltechDemo")
SQL_USER = os.getenv("SQL_USER", "")          # vacio = autenticacion de Windows
SQL_PWD = os.getenv("SQL_PWD", "")

# ---- Simulador ----
TICK_SEG = float(os.getenv("TICK_SEG", "1.0"))        # un tick por segundo
CAPACIDAD_TNH = float(os.getenv("CAPACIDAD_TNH", "5.0"))  # capacidad nominal t/h
FACTOR_PLAN = float(os.getenv("FACTOR_PLAN", "0.90"))     # plan = 90% de la capacidad

# ---- Metas de KPI (semaforo) ----
METAS = {
    "oee": 0.75,
    "disponibilidad": 0.90,
    "rendimiento": 0.85,
    "calidad": 0.95,
    "cumplimiento": 0.95,
}

# ---- Paleta Naltech (de la demo previa) ----
NAVY = "#063B59"
AZUL = "#0B6FA4"
VERDE = "#1C7C54"
ROJO = "#C0392B"
