# Demo Naltech — Extrusora de alimento Aquatech en tiempo real

Demo con datos **simulados**. FactoryTalk Optix simula la máquina, permite inyectar fallas y guarda
los datos en SQL Server. Un dashboard web en Next.js los muestra en tiempo real.

```
Optix (simulación, 1 s) <--ODBC--> SQL Server --ODBC--> Next.js --SSE--> navegadores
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
1. Abre `naltech_demo.optix` en Studio y pulsa **Run**. La base `NaltechDemo` y las tablas en vivo se crean solas.
2. Inicia el dashboard:
   ```
   cd dashboard
   npm install
   npm run build
   npm start
   ```
3. Crea las tablas de referencia y el historial simulado de las 3 líneas (52 semanas). Repite el comando cuando quieras llegar hasta la última semana cerrada:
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
| Resumen semanal (`/semanal`) | Producción, merma, reproceso, uso de capacidad y tiempo muerto por semana | `Lineas`, `ProduccionDiaria` y `ParadasDiarias`, creadas por `npm run historial`. Funciona sin Optix en marcha |
| Línea 2 en vivo (`/`) | OEE, sensores y fallas del turno | `Telemetria`, `Produccion` y `Paradas`, escritas por Optix, más las tablas de referencia |
| Cómo funciona la demo (`/demo`) | Diagrama animado: qué se simula y por dónde pasa la información | `Lineas` y los datos en vivo. Se abre con la flecha de la parte baja del menú |
| Base de datos (`/db`) | Qué guarda cada tabla y cómo se relacionan | El propio esquema de SQL Server. Las descripciones se graban desde `scripts/descripciones.mjs` |

## Tablas de referencia
`Lineas`, `Metas`, `Sensores`, `Fallas`, `Productos`, `Categorias` y `ZonasOee` guardan metas, rangos y nombres. El dashboard las lee
todas; Optix lee `Lineas`, `Sensores` y `Fallas` (`LeerConfig`, cada 10 s). `npm run tablas` crea lo que falte sin borrar datos ni pisar lo que hayas editado.

Los datos en vivo no se suman al historial: el resumen semanal los muestra aparte, como «hoy». Las fórmulas están al pie de esa página
y en `dashboard/lib/semanal.ts`. Los sucesos puestos a propósito, en `SUCESOS` de `dashboard/scripts/historial.mjs`.

## KPIs en vivo
| KPI | Fórmula | Meta inicial |
|---|---|---|
| OEE | Disponibilidad × Rendimiento × Calidad | 75 % |
| Disponibilidad | (min planificados − min de parada) ÷ min planificados | 90 % |
| Rendimiento | t producidas ÷ (t teóricas × Disponibilidad) | 80 % |
| Calidad | t conformes ÷ t producidas | 95 % |
| Cumplimiento | t producidas ÷ t del plan | 95 % |

Las metas se cambian en la tabla `Metas`. Las fórmulas están en `dashboard/lib/kpi.ts` y la página **Guía** del dashboard las
explica con los números del momento. Optix solo muestra la máquina y sus fallas; no calcula KPIs.
