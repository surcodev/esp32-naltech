# Demo Naltech — Extrusora de alimento para camarón en tiempo real

Demo con datos **simulados**. FactoryTalk Optix simula la máquina, permite inyectar fallas y guarda
los datos en SQL Server. Un dashboard web en Next.js los muestra en tiempo real.

```
Optix (simulación, 1 s) --ODBC--> SQL Server --ODBC--> Next.js --SSE--> navegadores
```

## Carpetas
| Carpeta | Contenido |
|---|---|
| `Nodes/`, `ProjectFiles/` | Proyecto Optix. La simulación está en `ProjectFiles/NetSolution/SimuladorMezcladora.cs` |
| `dashboard/` | Dashboard web (Next.js, TypeScript, Recharts) |
| `POC_ESP32/` | Prueba de concepto con un ESP32 real, independiente de la demo. `poc_esp32_optix` muestra una extrusora simulada dentro del ESP32, que actúa como PLC, con un DHT11 real; usa el firmware `plc_extrusora` por Wi-Fi (Modbus TCP). `poc_esp32_wifi_optix` es la prueba básica de LED y DHT11, con el mismo firmware o con `plc_esp32_dht11` |
| `Nodes_backup/` | Copia del proyecto Optix original |

## Requisitos
- FactoryTalk Optix Studio 1.8.1
- SQL Server y ODBC Driver 17 for SQL Server
- Node.js 24 (probado con 24.21)

## Puesta en marcha
1. Abre `naltech_demo.optix` en Studio y pulsa **Run**. La base `NaltechDemo` y sus tablas se crean solas.
2. Inicia el dashboard:
   ```
   cd dashboard
   npm install
   npm run build
   npm start
   ```
3. Crea el historial simulado de las 3 líneas (52 semanas). Repite el comando cuando quieras llegar hasta la última semana cerrada:
   ```
   npm run historial
   ```
4. Abre http://localhost:3000. Para desarrollar, usa `npm run dev`.

Sin configuración, el dashboard se conecta a `localhost` con autenticación de Windows. Para otro
servidor o usuario, copia `dashboard/.env.example` como `dashboard/.env.local` y edita `SQL_CADENA`.
Optix usa la variable `CadenaODBC` de `Nodes/Model/Maquina/Maquina.yaml`; ambas deben apuntar a la misma base.

## Páginas del dashboard
| Página | Contenido | Origen |
|---|---|---|
| Semanal, 3 líneas (`/semanal`) | Producción, merma, reproceso, uso de capacidad y tiempo muerto por semana | `Lineas`, `ProduccionDiaria` y `ParadasDiarias`, creadas por `npm run historial`. Funciona sin Optix en marcha |
| En vivo, Línea 2 (`/`) | OEE, sensores y fallas del turno | `Telemetria`, `Produccion` y `Paradas`, escritas por Optix |

Los datos en vivo no se suman al historial. Las fórmulas están al pie de la página semanal; fórmulas y metas, en
`dashboard/lib/semanal.ts`. Los sucesos puestos a propósito, en `SUCESOS` de `dashboard/scripts/historial.mjs`.

## KPIs en vivo
| KPI | Fórmula | Meta |
|---|---|---|
| OEE | Disponibilidad × Rendimiento × Calidad | 75 % |
| Disponibilidad | (min planificados − min de parada) ÷ min planificados | 90 % |
| Rendimiento | t producidas ÷ (t teóricas × Disponibilidad) | 85 % |
| Calidad | t conformes ÷ t producidas | 95 % |
| Cumplimiento | t producidas ÷ t del plan | 95 % |

Fórmulas y metas están en dos sitios que deben coincidir: `SimuladorMezcladora.cs` (Optix) y
`dashboard/lib/kpi.ts` (web). La pantalla **Guía** de ambos las explica con los números del momento.
