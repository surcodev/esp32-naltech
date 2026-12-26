/*
  ESP32 como PLC: servidor Modbus TCP por Wi-Fi, puerto 502.
  La red y la clave van en secretos.h. Sin librerias externas.

  Direcciones (base 0):
    Coils (lectura/escritura)
      0  LED         LED de la placa (GPIO2)
      1  Marcha      Arranca el proceso simulado
    Entradas discretas (solo lectura)
      0  BotonBoot   Boton BOOT de la placa (GPIO0), 1 = presionado
      1  EnConsigna  El proceso llego a la consigna (+-1.0)
    Holding registers (lectura/escritura)
      0  Consigna    0 a 100
    Input registers (solo lectura)
      0  Segundos    Segundos desde el arranque (vuelve a 0 en 65536)
      1  Proceso     Valor del proceso simulado x10
      2  Pulsaciones Veces que se presiono BOOT
      3  CicloMaxUs  Ciclo de programa mas largo del ultimo segundo (us)

  Seguridad: si pasan 5 s sin peticiones Modbus validas, la Marcha se apaga.
  Modbus TCP no tiene clave ni cifrado: usar solo en una red de confianza.

  Monitor Serie (115200): muestra la IP al conectarse y cada 10 s.
*/

#include <WiFi.h>
#include "secretos.h"

struct Conexion;   // el IDE de Arduino genera prototipos que la usan

const uint16_t PUERTO = 502;
const uint8_t PIN_LED = 2, PIN_BOOT = 0;
const uint32_t SIN_MAESTRO_MS = 5000;

enum : uint16_t { C_LED, C_MARCHA, N_COILS };
enum : uint16_t { D_BOOT, D_EN_CONSIGNA, N_DISCRETAS };
enum : uint16_t { H_CONSIGNA, N_HOLDING };
enum : uint16_t { I_SEGUNDOS, I_PROCESO, I_PULSACIONES, I_CICLO, N_INPUT };

bool coils[N_COILS], discretas[N_DISCRETAS];
uint16_t holding[N_HOLDING] = {50}, inputs[N_INPUT];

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

  digitalWrite(PIN_LED, coils[C_LED]);

  // Boton con antirrebote de 30 ms
  bool leido = digitalRead(PIN_BOOT) == LOW;
  if (leido != bootPrevio) { bootPrevio = leido; tBoot = ahora; }
  if (ahora - tBoot >= 30 && discretas[D_BOOT] != leido) {
    discretas[D_BOOT] = leido;
    if (leido) inputs[I_PULSACIONES]++;
  }

  // Proceso simulado: se acerca a la consigna en marcha y a 0 parado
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

// ----------------------------------------------------------------------- Wi-Fi
void red() {
  static uint32_t tAviso = 0;
  static bool conectado = false;
  bool ahora = WiFi.status() == WL_CONNECTED;
  if (ahora == conectado && millis() - tAviso < 10000) return;
  conectado = ahora;
  tAviso = millis();
  if (ahora) Serial.printf("Conectado. IP: %s  puerto %u  senal %d dBm\n", WiFi.localIP().toString().c_str(), PUERTO, WiFi.RSSI());
  else Serial.println("Sin Wi-Fi. Revisa secretos.h y que la red sea de 2.4 GHz.");
}

void setup() {
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BOOT, INPUT_PULLUP);
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.setHostname("plc-esp32");
  WiFi.setSleep(false);              // respuesta mas rapida
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NOMBRE, WIFI_CLAVE);
  servidor.begin();
}

// El programa corre aunque no haya Wi-Fi
void loop() {
  modbus();
  programa();
  red();
}
