# Demo Naltech — Simulador de mezcladora + Dashboard OEE en tiempo real

Demo (datos **simulados**) para Naltech. Simula una extrusora/mezcladora de alimento de
camarón, permite inyectar fallas, guarda la telemetría en **SQL Server vía ODBC** y muestra
un **dashboard web en tiempo real** con 5 KPIs.

![demo](docs/preview.png)

## KPIs
| KPI | Fórmula |
|---|---|
| Disponibilidad | (min_planificados − min_parada) / min_planificados |
| Rendimiento | tn_producidas / tn_teoricas |
| Calidad | tn_conformes / tn_producidas |
| **OEE** | Disponibilidad × Rendimiento × Calidad |
| Cumplimiento | tn_producidas / tn_plan |

Metas por defecto: OEE 75 %, Disp 90 %, Rend 85 %, Cal 95 %, Cumpl 95 % (editables en `backend/config.py`).

## Arquitectura
- **backend/** — FastAPI (un solo proceso):
  - tarea de fondo = simulador de la máquina (1 tick/seg),
  - inserta telemetría/producción/paradas en SQL Server vía `pyodbc`,
  - empuja cada snapshot por **WebSocket** a los navegadores.
- **frontend/** — HTML + JS + Chart.js + máquina en SVG animado. Sin build.

## Requisitos
- Python 3.10+
- SQL Server (Express sirve) + **ODBC Driver 17 o 18 for SQL Server**
- Internet para cargar Chart.js desde CDN (solo el gráfico)

> Si no hay SQL Server disponible la demo **igual corre** (modo memoria): el dashboard
> funciona y lo indica con `SQL: memoria`. Para cumplir el criterio de guardado real,
> configura la conexión.

## Puesta en marcha (Windows / PowerShell)

### Opción rápida
```powershell
.\start.ps1
```
Crea el venv, instala dependencias, copia `.env` desde la plantilla y levanta el servidor.
Luego abre **http://localhost:8000**.

### Paso a paso
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env   # edita tus datos de SQL Server
uvicorn app:app --host 0.0.0.0 --port 8000
```

### Configurar SQL Server (`backend/.env`)
```
SQL_DRIVER=ODBC Driver 17 for SQL Server
SQL_SERVER=localhost\SQLEXPRESS
SQL_DB=NaltechDemo
SQL_USER=            # vacío = autenticación de Windows
SQL_PWD=
```
La base y las tablas se crean solas al arrancar. También está `backend/schema.sql` para
crearlas a mano.

## Uso de la demo
1. Abre el dashboard — los 5 KPIs se actualizan solos.
2. Panel **Simular falla**: activa sobretemperatura, sobrecarga del motor, vibración,
   parada de emergencia o baja alimentación. La máquina cambia de color, se registra una
   parada en la BD y los KPIs se degradan en vivo.
3. **Reparar / Reanudar** restaura la operación.

## Verificar el guardado en SQL Server
```sql
USE NaltechDemo;
SELECT TOP 20 * FROM dbo.Telemetria ORDER BY id DESC;
SELECT * FROM dbo.Paradas ORDER BY id DESC;
```

## Estructura
```
naltech_demo/
├─ backend/
│  ├─ app.py          # FastAPI + WebSocket + bucle de simulación
│  ├─ simulator.py    # modelo de la máquina y fallas
│  ├─ db.py           # SQL Server vía ODBC (pyodbc)
│  ├─ config.py       # .env, metas, paleta
│  ├─ schema.sql
│  ├─ requirements.txt
│  └─ .env.example
├─ frontend/
│  ├─ index.html      # dashboard + máquina SVG
│  ├─ app.js          # WebSocket + render + Chart.js
│  └─ styles.css
├─ start.ps1
└─ README.md
```

> **DEMO** — los datos son simulados y no representan la producción real de la planta.
