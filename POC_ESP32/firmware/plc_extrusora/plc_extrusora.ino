/*
  ESP32 DevKit V1 como PLC de una extrusora simulada, con un sensor DHT11 real.
  La logica (marcha, fallas, paros y KPIs) corre aqui; Optix solo muestra y manda ordenes.
  Sin librerias externas. Publica lo mismo por dos vias:
    Wi-Fi  Modbus TCP, puerto 502. Solo si existe secretos.h con la red y la clave.
    USB    Modbus RTU, unidad 1, 38400 baudios, 8N1

  Conexion del DHT11 de 3 pines: VCC -> 3V3, GND -> GND, DAT -> D4 (GPIO4)
  Boton BOOT de la placa: paro de emergencia. Queda activo hasta repararlo.

  Direcciones (base 0). Las primeras son iguales a las de plc_esp32_dht11.
    Coils (lectura/escritura)
      0  LED              LED de la placa (GPIO2). Tambien enciende con el paro de emergencia
      1  Marcha           Arranca la extrusora. Se apaga sola con sobrecarga o emergencia
      2  FallaSobretemp   3  FallaSobrecarga   4  FallaVibracion   5  FallaBajaAlim
      6  FallaEmergencia  Tambien la activa el boton BOOT
      7  Reparar          Quita todas las fallas y vuelve sola a 0
      8  ReiniciarKpis    Pone los KPIs en cero y vuelve sola a 0
    Entradas discretas (solo lectura)
      0  BotonBoot   1  EnConsigna   2  Girando
      Fuera de rango: 3 Rpm  4 TempBarril  5 Amperaje  6 Vibracion  7 Presion  8 Flujo  9 Ambiente
    Holding registers (lectura/escritura)
      0  Consigna         Velocidad en %, 0 a 100. 90 % = 300 rpm
    Input registers (solo lectura)
      0  Segundos    1  Proceso x10 (velocidad real en %)   2  Pulsaciones   3  CicloMaxUs
      4  Temperatura del DHT11 x10, con signo   5  Humedad x10   6  EdadSensor   7  ErrSensor
      8  Rpm   9  TempBarril x10   10  Amperaje x10   11  Vibracion x10   12  Presion x10
      13 Flujo x100 (t/h)   14  NivelTolva x10
      15 Estado      0 reposo, 1 operando, 2 advertencia, 3 falla, 4 emergencia
      16 Cuadro      0 a 7, para animar el tornillo
      17 Oee x10   18  Disponibilidad x10   19  Rendimiento x10   20  Calidad x10   21  Kg

  Seguridad: si pasan 5 s sin peticiones Modbus validas, la Marcha se apaga.
  Modbus TCP no tiene clave ni cifrado: usar solo en una red de confianza.
  No usar Serial.print ni dejar abierto el Monitor Serie: el puerto lo ocupa Modbus.
*/

#include <WiFi.h>
#if __has_include("secretos.h")
#include "secretos.h"
#endif

struct Conexion;   // el IDE de Arduino genera prototipos que la usan

const uint16_t PUERTO = 502;
const uint8_t PIN_LED = 2, PIN_BOOT = 0, PIN_DHT = 4;
const uint32_t SIN_MAESTRO_MS = 5000;

enum : uint16_t { C_LED, C_MARCHA, C_SOBRETEMP, C_SOBRECARGA, C_VIBRACION, C_BAJA_ALIM, C_EMERGENCIA, C_REPARAR, C_REINICIAR, N_COILS };
enum : uint16_t { D_BOOT, D_EN_CONSIGNA, D_GIRANDO, D_RPM, D_TEMP, D_AMP, D_VIB, D_PRES, D_FLUJO, D_AMBIENTE, N_DISCRETAS };
enum : uint16_t { H_CONSIGNA, N_HOLDING };
enum : uint16_t { I_SEGUNDOS, I_PROCESO, I_PULSACIONES, I_CICLO, I_TEMPERATURA, I_HUMEDAD, I_EDAD, I_ERRORES,
                  I_RPM, I_BARRIL, I_AMP, I_VIB, I_PRES, I_FLUJO, I_NIVEL, I_ESTADO, I_CUADRO,
                  I_OEE, I_DISP, I_REND, I_CAL, I_KG, N_INPUT };

bool coils[N_COILS], discretas[N_DISCRETAS];
uint16_t holding[N_HOLDING] = {90}, inputs[N_INPUT];

uint32_t tPeticion = 0;            // ultima peticion Modbus valida

// ---------------------------------------------------------------- programa PLC
void programa() {
  static uint32_t tProceso = 0, tBoot = 0, tSegundo = 0, tCiclo = 0, cicloMax = 0;
  static float proceso = 0;
  static bool bootPrevio = false;
  uint32_t ahora = millis(), us = micros();

  if (tCiclo && us - tCiclo > cicloMax) cicloMax = us - tCiclo;
  tCiclo = us;

  // Parada segura al perder la comunicacion
  if (ahora - tPeticion > SIN_MAESTRO_MS) coils[C_MARCHA] = false;

  digitalWrite(PIN_LED, coils[C_LED] || coils[C_EMERGENCIA]);   // piloto del paro de emergencia

  // Boton con antirrebote de 30 ms
  bool leido = digitalRead(PIN_BOOT) == LOW;
  if (leido != bootPrevio) { bootPrevio = leido; tBoot = ahora; }
  if (ahora - tBoot >= 30 && discretas[D_BOOT] != leido) {
    discretas[D_BOOT] = leido;
    if (leido) { inputs[I_PULSACIONES]++; coils[C_EMERGENCIA] = true; }
  }

  // Velocidad real: se acerca a la consigna en marcha y a 0 parado
  if (ahora - tProceso >= 100) {
    tProceso = ahora;
    float meta = coils[C_MARCHA] ? holding[H_CONSIGNA] : 0;
    proceso += (meta - proceso) * 0.05f;
    inputs[I_PROCESO] = (uint16_t)(proceso * 10 + 0.5f);
    discretas[D_EN_CONSIGNA] = coils[C_MARCHA] && fabsf(meta - proceso) <= 1.0f;
  }

  if (ahora - tSegundo >= 1000) {
    tSegundo += 1000;
    inputs[I_SEGUNDOS]++;
    inputs[I_CICLO] = cicloMax > 65535 ? 65535 : cicloMax;
    cicloMax = 0;
  }
}

// ------------------------------------------------------------------- extrusora
const float CAPACIDAD = 5.0, VEL_NOMINAL = 90.0;   // t/h a la velocidad nominal (%)
const uint32_t DISPARO_MS = 3000;                  // el rele termico tarda en cortar el motor
const float AMBIENTE_MAX = 32.0;

float ruido(float v, float pct) { return v * (1 + (random(-1000, 1001) / 1000.0f) * pct); }
uint16_t reg(float v, float escala) { return v <= 0 ? 0 : (uint16_t)min(65535.0f, v * escala + 0.5f); }

void extrusora() {
  static uint32_t tPaso = 0, tCuadro = 0, tSobrecarga = 0;
  static float barril = 85, nivel = 100;
  static bool turno = false;                       // el turno empieza con la primera Marcha
  static double sPlan = 0, sParada = 0, kg = 0, kgTeor = 0, kgBuenos = 0;
  uint32_t ahora = millis();

  // Mandos de un solo toque
  if (coils[C_REPARAR]) {
    for (int i = C_SOBRETEMP; i <= C_EMERGENCIA; i++) coils[i] = false;
    nivel = 100;
    coils[C_REPARAR] = false;
  }
  if (coils[C_REINICIAR]) {
    sPlan = sParada = kg = kgTeor = kgBuenos = 0;
    turno = false;
    coils[C_REINICIAR] = false;
  }

  // Enclavamientos: se revisan en cada ciclo, no cada medio segundo
  if (!coils[C_SOBRECARGA]) tSobrecarga = ahora;
  bool disparo = ahora - tSobrecarga >= DISPARO_MS;
  if (coils[C_EMERGENCIA] || disparo) coils[C_MARCHA] = false;
  bool marcha = coils[C_MARCHA];
  if (marcha) turno = true;

  float vel = inputs[I_PROCESO] / 10.0f;           // % real; sube y baja con rampa
  if (coils[C_EMERGENCIA]) vel = 0;                // la emergencia corta de golpe
  bool gira = vel > 2;
  discretas[D_GIRANDO] = gira;
  if (gira && ahora - tCuadro >= 300) { tCuadro = ahora; inputs[I_CUADRO] = (inputs[I_CUADRO] + 1) % 8; }

  bool falla = coils[C_SOBRETEMP] || coils[C_SOBRECARGA] || coils[C_VIBRACION] || coils[C_BAJA_ALIM];
  inputs[I_ESTADO] = coils[C_EMERGENCIA] ? 4 : disparo ? 3 : falla ? 2 : marcha ? 1 : 0;

  if (ahora - tPaso < 500) return;
  float dt = (ahora - tPaso) / 1000.0f;
  tPaso = ahora;

  float carga = vel / VEL_NOMINAL;                 // 1 = operacion normal
  barril += ((coils[C_SOBRETEMP] ? 118 : 85) - barril) * 0.05f;
  nivel = constrain(nivel + (coils[C_BAJA_ALIM] ? (gira ? -2 : 0) : 1) * dt, 0.0f, 100.0f);
  float rpm = ruido(300 * carga, 0.01), temp = ruido(barril, 0.01);
  float amp = marcha && gira ? ruido(coils[C_SOBRECARGA] ? 185 : 30 + 90 * carga, 0.02) : 0;
  float vib = gira ? ruido(coils[C_VIBRACION] ? 8.5 : 2 * carga, 0.03) : 0;
  float pres = ruido((coils[C_BAJA_ALIM] ? 26 : 40) * carga, 0.02);
  float flujo = ruido(CAPACIDAD * carga * (coils[C_BAJA_ALIM] ? 0.35 : 1), 0.02);
  if (!gira) flujo = pres = rpm = 0;

  inputs[I_RPM] = reg(rpm, 1);     inputs[I_BARRIL] = reg(temp, 10); inputs[I_AMP] = reg(amp, 10);
  inputs[I_VIB] = reg(vib, 10);    inputs[I_PRES] = reg(pres, 10);   inputs[I_FLUJO] = reg(flujo, 100);
  inputs[I_NIVEL] = reg(nivel, 10);

  // Fuera de rango: durante la rampa de arranque los valores bajos son normales
  bool estable = marcha && discretas[D_EN_CONSIGNA];
  discretas[D_RPM] = estable && (rpm < 270 || rpm > 330);
  discretas[D_TEMP] = temp < 75 || temp > 95;
  discretas[D_AMP] = amp > 140 || (estable && amp < 100);
  discretas[D_VIB] = vib > 4;
  discretas[D_PRES] = pres > 45 || (estable && pres < 35);
  discretas[D_FLUJO] = flujo > 5.5 || (estable && flujo < 4.5);
  discretas[D_AMBIENTE] = inputs[I_EDAD] <= 10 && (int16_t)inputs[I_TEMPERATURA] > AMBIENTE_MAX * 10;

  if (turno) {
    double hecho = flujo * 1000 / 3600 * dt;
    sPlan += dt;
    if (!marcha) sParada += dt;
    else kgTeor += CAPACIDAD * 1000 / 3600 * dt;   // solo el tiempo en marcha
    kg += hecho;
    kgBuenos += hecho * (0.99 - (coils[C_SOBRETEMP] ? 0.08 : 0) - (coils[C_VIBRACION] ? 0.05 : 0));
  }
  double disp = sPlan > 0 ? (sPlan - sParada) / sPlan : 0;
  double rend = kgTeor > 0 ? kg / kgTeor : 0, cal = kg > 0 ? kgBuenos / kg : 0;
  inputs[I_DISP] = reg(disp, 1000); inputs[I_REND] = reg(rend, 1000); inputs[I_CAL] = reg(cal, 1000);
  inputs[I_OEE] = reg(disp * rend * cal, 1000);
  inputs[I_KG] = reg(kg, 1);
}

// ----------------------------------------------------------------------- DHT11
// Se lee sin detener el programa: una interrupcion anota cuando baja la senal y el tiempo
// entre bajadas da cada bit (~77 us = 0, ~120 us = 1). Asi no se pierden mensajes Modbus.
const int MAX_BAJADAS = 48;
volatile uint32_t bajadas[MAX_BAJADAS];
volatile int nBajadas = 0;

void IRAM_ATTR alBajar() {
  if (nBajadas < MAX_BAJADAS) bajadas[nBajadas++] = micros();
}

bool interpretar() {
  int n = nBajadas;
  if (n < 41) return false;
  uint8_t d[5] = {0};
  for (int i = 0; i < 40; i++)        // los 40 bits son siempre los ultimos intervalos
    d[i / 8] = d[i / 8] << 1 | (bajadas[n - 40 + i] - bajadas[n - 41 + i] > 100);
  if ((uint8_t)(d[0] + d[1] + d[2] + d[3]) != d[4]) return false;

  int temp = d[2] * 10 + (d[3] & 0x7F);
  if (d[3] & 0x80) temp = -temp;
  int hum = d[0] * 10 + d[1];
  if (hum < 1 || hum > 1000 || temp < -200 || temp > 600) return false;   // dato absurdo
  inputs[I_TEMPERATURA] = (uint16_t)(int16_t)temp;
  inputs[I_HUMEDAD] = hum;
  return true;
}

void sensor() {
  static enum { ESPERA, INICIO, RECIBE } paso = ESPERA;
  static uint32_t tPaso = 0, tValida = 0;
  static bool hay = false;
  uint32_t ahora = millis();
  if (paso == ESPERA && ahora - tPaso >= 2000) {        // necesita al menos 1 s entre lecturas
    digitalWrite(PIN_DHT, LOW);                         // pulso de inicio
    paso = INICIO; tPaso = ahora;
  } else if (paso == INICIO && ahora - tPaso >= 20) {
    nBajadas = 0;
    digitalWrite(PIN_DHT, HIGH);                        // suelta la linea; ahora habla el sensor
    attachInterrupt(PIN_DHT, alBajar, FALLING);
    paso = RECIBE; tPaso = ahora;
  } else if (paso == RECIBE && ahora - tPaso >= 10) {   // la respuesta dura unos 5 ms
    detachInterrupt(PIN_DHT);
    if (interpretar()) { hay = true; tValida = ahora; }
    else inputs[I_ERRORES]++;
    paso = ESPERA; tPaso = ahora;
  }
  uint32_t edad = (ahora - tValida) / 1000;
  inputs[I_EDAD] = !hay || edad > 65534 ? 65535 : edad;
}

// ------------------------------------------------------------------ Modbus TCP
// Cabecera de 7 bytes: transaccion (2), protocolo (2), longitud (2), unidad (1)
const size_t CAB = 7, MAX_TRAMA = 260;
const int MAX_CLIENTES = 4;

struct Conexion {
  WiFiClient cliente;
  uint8_t trama[MAX_TRAMA];
  size_t largo;
};

WiFiServer servidor(PUERTO, MAX_CLIENTES);
Conexion conexiones[MAX_CLIENTES];

uint16_t palabra(const uint8_t *p) { return (p[0] << 8) | p[1]; }

size_t excepcion(uint8_t *r, uint8_t codigo) {
  r[0] |= 0x80;
  r[1] = codigo;
  return 2;
}

// p: peticion desde el codigo de funcion, n bytes. Devuelve el largo de la respuesta r.
size_t responder(const uint8_t *p, size_t n, uint8_t *r) {
  uint8_t f = p[0];
  r[0] = f;
  bool multiple = f == 15 || f == 16;
  if (f < 1 || (f > 6 && !multiple)) return excepcion(r, 1);
  if (multiple ? (n < 6 || n != 6u + p[5]) : n != 5) return excepcion(r, 3);
  uint16_t dir = palabra(p + 1), val = palabra(p + 3);

  switch (f) {
    case 1: case 2: {
      const bool *t = f == 1 ? coils : discretas;
      uint32_t max = f == 1 ? (uint32_t)N_COILS : (uint32_t)N_DISCRETAS;
      if (val < 1 || val > 2000) return excepcion(r, 3);
      if ((uint32_t)dir + val > max) return excepcion(r, 2);
      r[1] = (val + 7) / 8;
      memset(r + 2, 0, r[1]);
      for (int i = 0; i < val; i++) if (t[dir + i]) r[2 + i / 8] |= 1 << (i % 8);
      return 2 + r[1];
    }
    case 3: case 4: {
      const uint16_t *t = f == 3 ? holding : inputs;
      uint32_t max = f == 3 ? (uint32_t)N_HOLDING : (uint32_t)N_INPUT;
      if (val < 1 || val > 125) return excepcion(r, 3);
      if ((uint32_t)dir + val > max) return excepcion(r, 2);
      r[1] = val * 2;
      for (int i = 0; i < val; i++) { r[2 + 2 * i] = t[dir + i] >> 8; r[3 + 2 * i] = t[dir + i] & 0xFF; }
      return 2 + r[1];
    }
    case 5:
      if (dir >= N_COILS) return excepcion(r, 2);
      if (val != 0xFF00 && val != 0) return excepcion(r, 3);
      coils[dir] = val != 0;
      break;
    case 6:
      if (dir >= N_HOLDING) return excepcion(r, 2);
      if (dir == H_CONSIGNA && val > 100) return excepcion(r, 3);
      holding[dir] = val;
      break;
    case 15:
      if (val < 1 || p[5] != (val + 7) / 8) return excepcion(r, 3);
      if ((uint32_t)dir + val > N_COILS) return excepcion(r, 2);
      for (int i = 0; i < val; i++) coils[dir + i] = p[6 + i / 8] >> (i % 8) & 1;
      break;
    case 16:
      if (val < 1 || val > 123 || p[5] != val * 2) return excepcion(r, 3);
      if ((uint32_t)dir + val > N_HOLDING) return excepcion(r, 2);
      for (int i = 0; i < val; i++)
        if (dir + i == H_CONSIGNA && palabra(p + 6 + 2 * i) > 100) return excepcion(r, 3);
      for (int i = 0; i < val; i++) holding[dir + i] = palabra(p + 6 + 2 * i);
      break;
  }
  memcpy(r + 1, p + 1, 4);   // respuesta de escritura: direccion y valor/cantidad
  return 5;
}

void atender(Conexion &c) {
  while (c.cliente.available()) {
    // Lee solo hasta completar la trama en curso
    size_t meta = c.largo < CAB ? CAB : 6 + palabra(c.trama + 4);
    int n = c.cliente.read(c.trama + c.largo, meta - c.largo);
    if (n <= 0) return;
    c.largo += n;
    if (c.largo < CAB) continue;

    uint16_t longitud = palabra(c.trama + 4);   // unidad + funcion + datos
    if (palabra(c.trama + 2) != 0 || longitud < 2 || 6u + longitud > MAX_TRAMA) {
      c.cliente.stop();                         // no es Modbus TCP
      return;
    }
    if (c.largo < 6u + longitud) continue;

    uint8_t r[MAX_TRAMA];
    memcpy(r, c.trama, CAB);
    size_t m = responder(c.trama + CAB, longitud - 1, r + CAB);
    r[4] = (m + 1) >> 8;
    r[5] = (m + 1) & 0xFF;
    c.cliente.write(r, CAB + m);
    if (!(r[CAB] & 0x80)) tPeticion = millis();
    c.largo = 0;
  }
}

void modbus() {
  WiFiClient nuevo = servidor.available();
  if (nuevo) {
    int libre = -1;
    for (int i = 0; i < MAX_CLIENTES; i++)
      if (!conexiones[i].cliente.connected()) { libre = i; break; }
    if (libre < 0) nuevo.stop();
    else {
      nuevo.setNoDelay(true);
      conexiones[libre].cliente = nuevo;
      conexiones[libre].largo = 0;
    }
  }
  for (Conexion &c : conexiones) if (c.cliente.connected()) atender(c);
}

// ------------------------------------------------------------- Modbus RTU (USB)
const uint8_t UNIDAD = 1;
const uint32_t SILENCIO_MS = 20;   // descarta una trama incompleta

uint16_t crc16(const uint8_t *p, size_t n) {
  uint16_t crc = 0xFFFF;
  while (n--) {
    crc ^= *p++;
    for (int i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xA001 : crc >> 1;
  }
  return crc;
}

void modbusUsb() {
  static uint8_t trama[256];
  static size_t largo = 0;
  static uint32_t tByte = 0;
  if (largo && millis() - tByte > SILENCIO_MS) largo = 0;
  while (Serial.available()) {
    trama[largo++] = Serial.read();
    tByte = millis();
    // Las escrituras multiples (15 y 16) llevan su cantidad de datos en el byte 6
    bool multiple = largo > 1 && (trama[1] == 15 || trama[1] == 16);
    size_t total = !multiple ? 8 : largo < 7 ? 9 : 9 + trama[6];
    if (total > sizeof(trama)) { largo = 0; continue; }
    if (largo < total) continue;
    largo = 0;
    if (trama[0] != UNIDAD || crc16(trama, total - 2) != (trama[total - 2] | trama[total - 1] << 8)) continue;
    uint8_t r[MAX_TRAMA] = {UNIDAD};
    size_t n = 1 + responder(trama + 1, total - 3, r + 1);
    if (!(r[1] & 0x80)) tPeticion = millis();
    uint16_t c = crc16(r, n);
    r[n++] = c & 0xFF;
    r[n++] = c >> 8;
    Serial.write(r, n);
  }
}

void setup() {
  inputs[I_EDAD] = 65535;
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BOOT, INPUT_PULLUP);
  pinMode(PIN_DHT, OUTPUT_OPEN_DRAIN | PULLUP);   // salida y entrada por el mismo cable
  digitalWrite(PIN_DHT, HIGH);
  Serial.begin(38400);
#ifdef WIFI_NOMBRE
  WiFi.mode(WIFI_STA);
  WiFi.setHostname("plc-esp32");
  WiFi.setSleep(false);              // respuesta mas rapida
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NOMBRE, WIFI_CLAVE);
  servidor.begin();
#endif
}

void loop() {
  modbusUsb();
#ifdef WIFI_NOMBRE
  modbus();
#endif
  programa();
  extrusora();
  sensor();
}
