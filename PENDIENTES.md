# Pendientes — Demo Naltech (Optix + Web)

Estado al 2026-12-25. Para retomar sin re-investigar.

> **Avance 2026-12-25 (sesión 2):** items 1-4 implementados en código. Falta SOLO la
> verificación manual en Studio (item 5) + el PackageReference de ODBC que genera Studio.
> Detalle de lo hecho al final de cada item y en "## Hecho sesión 2".

## Arquitectura acordada
- **Optix** (FactoryTalk Optix 1.8.1.27) = la máquina: gráfico animado + simulación en
  **NetLogic C#** + inyección de fallas + escritura a **SQL Server vía ODBC**.
- **Web server** (FastAPI, carpeta `backend/`) = dashboard de 5 KPIs que **lee directo de
  SQL Server**. Ya NO dibuja la máquina.
- **SQL Server / ODBC** = almacén común (tablas Telemetria, Produccion, Paradas).
- KPIs: OEE = Disp×Rend×Cal, Disponibilidad, Rendimiento, Calidad, Cumplimiento.

## Backup
- `Nodes_backup/` y `naltech_demo.optix.bak` = estado original del proyecto Optix antes de
  tocarlo. Si algo rompe la carga en Studio, restaurar desde ahí.

---

## HECHO
- [x] Variables del modelo: `Nodes/Model/Model.yaml` → `Nodes/Model/Maquina/Maquina.yaml`
      (telemetría, textos, colores, fallas, acumuladores de producción, `CadenaODBC`).
- [x] Backend web (versión vieja, 2 procesos) funcionando: `backend/` + `frontend/`.
      OJO: hoy el `frontend` tiene la máquina SVG y el `web.py` recibe datos del simulador
      Python. **Hay que cambiarlo** (ver pendientes).
- [x] Investigación completa del formato Optix (patrones reales en `E:\OPTIX\PROJECTS\optix_pan`).

## Hecho sesión 2 (2026-12-25)
- [x] **Item 1** — `ProjectFiles/NetSolution/SimuladorMezcladora.cs`: clase
      `SimuladorMezcladora : BaseNetLogic`. PeriodicTask `Ciclo` (1 s) con la física portada de
      `simulator.py` (NOM, efectos de 5 fallas, acumuladores, textos, colores, Angulo). Hilo SQL
      aparte (`SqlLoop`, PeriodicTask 1 s con `Interlocked`) usa `System.Data.Odbc`: crea BD/tablas,
      INSERT Telemetria+Produccion por tick, Paradas por flanco de falla, refleja `SqlOk`/`SqlMensaje`.
      Métodos `[ExportMethod] Reparar` y `Reiniciar`. **Compila limpio con dotnet** (0 warn/0 err).
- [x] **Item 1** — `Nodes/NetLogic/NetLogic.yaml`: objeto `SimuladorMezcladora`
      (Id g=7b618955ec394e2dad290e8a4629d011) con métodos Reparar/Reiniciar.
- [x] **Item 2** — `naltech_demo.optix`: añadidas deps 8-14 (Core:Net 3.0, CoreBase:Net 2.1,
      UI:Net 22.0, HMIProject:Net 6.0, NativeUI:Net 3.3, Retentivity:Net 1.1, NetLogic 4.0).
- [x] **Item 3** — `Nodes/UI/UI.yaml` MainWindow: dibujo (tolva/barril/tornillo rotando/motor/
      rodamiento/salida con FillColor por DynamicLink a Color*), badge de estado, 6 sensores por
      texto, 5 Switch de falla (two-way a Falla*), botones Reparar/Reiniciar (MouseClick→método),
      label SqlMensaje.
- [x] **Item 4** — Web ahora es solo dashboard que lee SQL: `backend/web.py` reescrito (bucle
      async lee última Produccion/Telemetria/Paradas cada 1 s y emite por WebSocket, sin /api/ingest
      ni fallas). `backend/db.py` + lectores `leer_ultima_*`/`leer_paradas`. `frontend/` sin SVG ni
      panel de fallas (5 KPIs + sensores + paradas de SQL + tendencia). Borrados `sim.py`,
      `simulator.py`, `run_sim.ps1`; `start.ps1` solo levanta web; `backend/.env` creado.
      **py_compile OK.**

## PENDIENTE (verificación manual, requiere Studio)

### 0. ODBC PackageReference (al abrir en Studio)
- [ ] Studio genera el `.csproj` en `ProjectFiles/NetSolution/` al cargar. Añadirle
      `<PackageReference Include="System.Data.Odbc" Version="8.0.0" />` (no está en el runtime base).
      Si Studio lo borra al regenerar, re-añadir. (El `.cs` ya compila con esa referencia probada en
      `/tmp/naltech_build/build.csproj`.)

### 1. Optix — NetLogic (simulación + ODBC)  [HECHO — ver arriba]
- [ ] `Nodes/NetLogic/NetLogic.yaml`: añadir objeto NetLogic `SimuladorMezcladora` con
      métodos `ExportMethod`. Formato (de optix_pan):
      ```yaml
      Name: NetLogic
      Type: NetLogicCategoryFolder
      Children:
      - Name: SimuladorMezcladora
        Id: g=<guid-nuevo>
        Type: NetLogic
        Children:
        - { Class: Method, Name: Reparar }
        - { Class: Method, Name: Reiniciar }
        # los toggles de falla se hacen escribiendo las variables Falla* desde botones,
        # o con métodos ActivarFalla/… si se prefiere.
      ```
- [ ] `ProjectFiles/NetSolution/SimuladorMezcladora.cs`: clase `SimuladorMezcladora : BaseNetLogic`.
      - Patrón probado en `optix_pan/ProjectFiles/NetSolution/SimuladorProceso.cs`:
        `Start()` crea `PeriodicTask(Ciclo, 1000, LogicObject)`; `Project.Current.Get("Model/Maquina")`;
        leer/escribir con `GetVariable(nombre).Value = new UAValue(valor)`.
      - Portar la física de `backend/simulator.py` (NOM, efectos de falla, acumuladores, KPIs).
      - Escribir textos (`RpmTxt`…), colores (`ColorEstado`, `ColorBarril`…), `Girando`, `Angulo`.
      - **SQL Server vía ODBC**: `using System.Data.Odbc;` leer `CadenaODBC`, crear BD/tablas si
        faltan (ver `backend/schema.sql`), INSERT en Telemetria y Produccion cada tick; Paradas
        al activar/reparar falla. Reflejar `SqlOk`/`SqlMensaje`. Hacerlo en hilo aparte para no
        bloquear si no hay SQL (igual que `MonitorBaseDatos.cs`).
- [ ] **Assembly ODBC**: `System.Data.Odbc` no está en el runtime base de .NET 8. Añadir al
      `naltech_demo.csproj` (lo genera Studio en `ProjectFiles/NetSolution/`):
      `<PackageReference Include="System.Data.Odbc" Version="8.0.0" />`.
      Verificar que Studio no lo borre al regenerar; si lo borra, re-añadir.
      *(Alternativa si falla: usar módulo nativo FTOptix.ODBCStore + DataLogger, pero su YAML
      es más complejo y no hay ejemplo en disco.)*
- [ ] Compilar-probar el `.cs` ANTES de abrir Studio: con `dotnet` (hay 10.0.404) crear csproj
      temporal referenciando los DLL de
      `E:\OPTIX\Studio 1.8.1.27\Modules\*\...\*.dll` (ver lista exacta en
      `optix_pan/ProjectFiles/NetSolution/temp1.references`) + `System.Data.Odbc`.

### 2. Optix — dependencias del proyecto
- [ ] Editar `naltech_demo.optix` → bloque `Dependencies:` añadir (índices ≠ 7; copiar versiones
      exactas de `optix_pan/temp1.optix`):
      `FTOptix.Core:Net 3.0`, `FTOptix.CoreBase:Net 2.1`, `FTOptix.UI:Net 22.0`,
      `FTOptix.HMIProject:Net 6.0`, `FTOptix.NativeUI:Net 3.3`, `FTOptix.Retentivity:Net 1.1`,
      `FTOptix.NetLogic 4.0`.

### 3. Optix — HMI de la máquina (MainWindow)
- [ ] Editar `Nodes/UI/UI.yaml` → nodo `MainWindow` (hoy vacío, por eso sale **blanco** en Run).
      Añadir bajo `Children` el dibujo de la extrusora/mezcladora:
      - Rectángulos/Elipses: tolva, barril horizontal, motor, salida; `FillColor` por `DynamicLink`
        a `Model/Maquina/ColorBarril|ColorMotor|…`.
      - Labels de sensores: `Text` por `DynamicLink` a `RpmTxt`, `TempTxt`, etc.
      - Badge de estado: `Text`→`EstadoTxt`, fondo→`ColorEstado`.
      - 5 Botones de falla (toggle de `FallaSobretemp`…) + botón **Reparar** (MouseClickEvent →
        método `Reparar` del NetLogic). Patrón de botón-llama-método en
        `optix_pan/Nodes/UI/Screens/Screens.yaml` líneas ~206-260.
      - (Opcional) animación: `Rotation` de un elemento por `DynamicLink` a `Angulo`.
      - Patrones Label/Panel/colores: mismo Screens.yaml líneas ~756-862.
- [ ] Logo/branding: copiar `backend/.. logo` si se quiere (hay `scripts/logo_naltech_blanco.png`
      en `C:\Users\noroot\Downloads\demo_dashboard`).

### 4. Web — pasar a "solo dashboard que lee SQL Server"
- [ ] `backend/web.py`: quitar `/api/ingest` y el estado en memoria; en su lugar un bucle que
      cada ~1 s consulte SQL Server (último registro de `Produccion` acumulado del día),
      calcule los 5 KPIs y los emita por WebSocket. Reutilizar fórmulas de `backend/simulator.py`.
- [ ] Borrar/retirar `backend/sim.py` y `backend/simulator.py` del flujo (la simulación ahora
      vive en Optix). Mantener `db.py` pero solo para **lectura**.
- [ ] `frontend/index.html` + `app.js`: quitar el SVG de la máquina y el panel de fallas; dejar
      solo las 5 tarjetas KPI + gráfico de tendencia + lista de paradas (leídas de SQL).
- [ ] `backend/.env`: apuntar al mismo SQL Server/BD que usa Optix (`CadenaODBC`).

### 5. Verificación final
- [ ] Optix: abrir en Studio, que **cargue sin errores** y compile el NetLogic.
- [ ] Optix Run: máquina animada, sensores vivos, botones de falla cambian color + registran parada.
- [ ] SQL: `SELECT TOP 20 * FROM dbo.Telemetria ORDER BY id DESC` muestra filas de Optix.
- [ ] Web: `run_web.ps1` → http://localhost:8000 muestra los 5 KPIs leídos de SQL, en vivo.

---

## Referencias clave (en disco)
- Proyecto ejemplo con TODO el formato: `E:\OPTIX\PROJECTS\optix_pan`
  - NetLogic objetos: `Nodes/NetLogic/NetLogic.yaml`
  - Simulador C# (patrón PeriodicTask + Model vars): `ProjectFiles/NetSolution/SimuladorProceso.cs`
  - Monitor BD en hilo (patrón robusto sin bloquear): `ProjectFiles/NetSolution/MonitorBaseDatos.cs`
  - Variables Model: `Nodes/Model/Proceso/Proceso.yaml`
  - Dependencias .optix: `temp1.optix`
  - Refs DLL para compilar: `ProjectFiles/NetSolution/temp1.references`
  - HMI (Label/Button/Panel/DynamicLink/EventHandler): `Nodes/UI/Screens/Screens.yaml`
- Módulos Optix: `E:\OPTIX\Studio 1.8.1.27\Modules\`
- dotnet disponible: 10.0.404 (compila net8.0).
- Demo Power BI previa (fórmulas KPI + branding): `C:\Users\noroot\Downloads\demo_dashboard`

## Notas de riesgo
- Editar YAML de Optix a mano es frágil: un `Id`/`Type` mal puede impedir que Studio cargue.
  Tras cada bloque, abrir en Studio para validar; si rompe, restaurar de `Nodes_backup/`.
- No se puede ejecutar Optix Studio desde aquí → el C# se compila con dotnet, pero el HMI y la
  carga del proyecto solo se validan abriendo Studio.
