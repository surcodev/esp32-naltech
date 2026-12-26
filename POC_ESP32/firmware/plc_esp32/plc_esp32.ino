/*
  ESP32 como PLC: esclavo Modbus RTU por el mismo cable USB (UART0).
  Unidad 1, 115200 baudios, 8N1. Sin librerias externas.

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

  No usar Serial.print: el puerto lo ocupa Modbus.
*/

const uint8_t UNIDAD = 1;
const uint8_t PIN_LED = 2, PIN_BOOT = 0;
const uint32_t SILENCIO_MS = 20;   // descarta una trama incompleta

enum : uint16_t { C_LED, C_MARCHA, N_COILS };
enum : uint16_t { D_BOOT, D_EN_CONSIGNA, N_DISCRETAS };
enum : uint16_t { H_CONSIGNA, N_HOLDING };
enum : uint16_t { I_SEGUNDOS, I_PROCESO, I_PULSACIONES, I_CICLO, N_INPUT };

bool coils[N_COILS], discretas[N_DISCRETAS];
uint16_t holding[N_HOLDING] = {50}, inputs[N_INPUT];

// ---------------------------------------------------------------- programa PLC
void programa() {
  static uint32_t tProceso = 0, tBoot = 0, tSegundo = 0, tCiclo = 0, cicloMax = 0;
  static float proceso = 0;
  static bool bootPrevio = false;
  uint32_t ahora = millis(), us = micros();

  if (tCiclo && us - tCiclo > cicloMax) cicloMax = us - tCiclo;
  tCiclo = us;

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

// ------------------------------------------------------------------ Modbus RTU
uint8_t trama[256];
size_t largo = 0;

uint16_t crc16(const uint8_t *p, size_t n) {
  uint16_t crc = 0xFFFF;
  while (n--) {
    crc ^= *p++;
    for (int i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xA001 : crc >> 1;
  }
  return crc;
}

uint16_t palabra(const uint8_t *p) { return (p[0] << 8) | p[1]; }

void enviar(uint8_t *r, size_t n) {
  uint16_t c = crc16(r, n);
  r[n++] = c & 0xFF;
  r[n++] = c >> 8;
  Serial.write(r, n);
}

void excepcion(uint8_t funcion, uint8_t codigo) {
  uint8_t r[5] = {UNIDAD, (uint8_t)(funcion | 0x80), codigo};
  enviar(r, 3);
}

// Bytes que debe tener la trama; 0 = aun no se sabe
size_t esperado() {
  if (largo < 2) return 0;
  uint8_t f = trama[1];
  if (f == 15 || f == 16) return largo < 7 ? 0 : 9 + trama[6];
  return 8;
}

void atender() {
  uint8_t f = trama[1];
  uint16_t dir = palabra(trama + 2), val = palabra(trama + 4);
  uint8_t r[256] = {UNIDAD, f};

  switch (f) {
    case 1: case 2: {
      const bool *t = f == 1 ? coils : discretas;
      uint32_t max = f == 1 ? (uint32_t)N_COILS : (uint32_t)N_DISCRETAS;
      if (val < 1 || val > 2000) return excepcion(f, 3);
      if ((uint32_t)dir + val > max) return excepcion(f, 2);
      r[2] = (val + 7) / 8;
      for (int i = 0; i < val; i++) if (t[dir + i]) r[3 + i / 8] |= 1 << (i % 8);
      return enviar(r, 3 + r[2]);
    }
    case 3: case 4: {
      const uint16_t *t = f == 3 ? holding : inputs;
      uint32_t max = f == 3 ? (uint32_t)N_HOLDING : (uint32_t)N_INPUT;
      if (val < 1 || val > 125) return excepcion(f, 3);
      if ((uint32_t)dir + val > max) return excepcion(f, 2);
      r[2] = val * 2;
      for (int i = 0; i < val; i++) { r[3 + 2 * i] = t[dir + i] >> 8; r[4 + 2 * i] = t[dir + i] & 0xFF; }
      return enviar(r, 3 + r[2]);
    }
    case 5:
      if (dir >= N_COILS) return excepcion(f, 2);
      if (val != 0xFF00 && val != 0) return excepcion(f, 3);
      coils[dir] = val != 0;
      break;
    case 6:
      if (dir >= N_HOLDING) return excepcion(f, 2);
      if (dir == H_CONSIGNA && val > 100) return excepcion(f, 3);
      holding[dir] = val;
      break;
    case 15:
      if (val < 1 || trama[6] != (val + 7) / 8) return excepcion(f, 3);
      if ((uint32_t)dir + val > N_COILS) return excepcion(f, 2);
      for (int i = 0; i < val; i++) coils[dir + i] = trama[7 + i / 8] >> (i % 8) & 1;
      break;
    case 16:
      if (val < 1 || val > 123 || trama[6] != val * 2) return excepcion(f, 3);
      if ((uint32_t)dir + val > N_HOLDING) return excepcion(f, 2);
      for (int i = 0; i < val; i++)
        if (dir + i == H_CONSIGNA && palabra(trama + 7 + 2 * i) > 100) return excepcion(f, 3);
      for (int i = 0; i < val; i++) holding[dir + i] = palabra(trama + 7 + 2 * i);
      break;
    default:
      return excepcion(f, 1);
  }
  memcpy(r + 2, trama + 2, 4);   // respuesta de escritura: direccion y valor/cantidad
  enviar(r, 6);
}

void modbus() {
  static uint32_t tByte = 0;
  if (largo && millis() - tByte > SILENCIO_MS) largo = 0;
  while (Serial.available()) {
    trama[largo++] = Serial.read();
    tByte = millis();
    size_t n = esperado();
    if (n > sizeof(trama)) { largo = 0; continue; }
    if (n && largo >= n) {
      bool valida = crc16(trama, n - 2) == (trama[n - 2] | trama[n - 1] << 8);
      if (valida && trama[0] == UNIDAD) atender();
      largo = 0;
    }
  }
}

void setup() {
  pinMode(PIN_LED, OUTPUT);
  pinMode(PIN_BOOT, INPUT_PULLUP);
  Serial.begin(115200);
}

void loop() {
  modbus();
  programa();
}
