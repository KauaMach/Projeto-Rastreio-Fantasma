/*
  Fantasmão GPS — rastreador ESP32 DevKit V1 (DOIT) + módulo GPS NEO-6M (GY-GPS6MV2)

  Arduino IDE:
    - Placa: "DOIT ESP32 DEVKIT V1" (pacote "esp32" by Espressif, versão 2.x ou 3.x)
    - Biblioteca: TinyGPSPlus (Mikal Hart)
    - Upload Speed 921600 (se falhar, use 115200). Se travar em "Connecting...",
      segure o botão BOOT da placa até começar a gravar.

  Ligação (DevKit V1, 30 pinos):
    GPS VCC -> 3V3 (ou VIN, que tem 5 V da USB)   GPS GND -> GND
    GPS TX  -> D16 / RX2 (GPIO16)                 GPS RX  -> D17 / TX2 (GPIO17, opcional)

  LED azul da placa (GPIO2):
    piscando rápido  = procurando sinal de GPS (normal nos primeiros 1–5 min ao ar livre)
    piscando lento   = GPS ok, sem Wi-Fi (guardando pontos no buffer)
    aceso fixo       = GPS ok e enviando
*/
#if !defined(ARDUINO_ARCH_ESP32)
#error "Selecione a placa 'DOIT ESP32 DEVKIT V1' em Ferramentas > Placa."
#endif

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <TinyGPSPlus.h>
#include "config.h"

TinyGPSPlus gps;
HardwareSerial GPSSerial(2);
WiFiClient plainClient;
WiFiClientSecure secureClient;
const bool USE_HTTPS = strncmp(SERVER_URL, "https", 5) == 0;

// ---- buffer circular para quando o Wi-Fi cair ----
struct FixPt {
  double lat, lon;
  float spd, course, hdop;
  uint8_t sats;
  uint32_t ts;      // hora do GPS (epoch UTC), 0 se ainda não tem data
  uint32_t ms;      // millis() da medição -> o servidor calcula a hora exata com age_ms
};
const int BUF_SIZE = 150;            // ~12 min de pontos a cada 5 s
FixPt buf[BUF_SIZE];
int bufHead = 0, bufCount = 0;

unsigned long lastSample = 0, lastSend = 0, lastWifiTry = 0, lastDiag = 0;
uint32_t discardedFixes = 0, droppedBatches = 0;

// epoch UTC a partir da data/hora do GPS (sem depender de fuso)
uint32_t gpsEpoch() {
  if (!gps.date.isValid() || !gps.time.isValid() || gps.date.year() < 2024) return 0;
  int y = gps.date.year(), m = gps.date.month(), d = gps.date.day();
  if (m <= 2) { y -= 1; m += 12; }
  long days = 365L * y + y / 4 - y / 100 + y / 400 + (153 * (m - 3) + 2) / 5 + d - 719469L;
  return (uint32_t)(days * 86400L + gps.time.hour() * 3600L + gps.time.minute() * 60L + gps.time.second());
}

bool hasFreshFix() {
  return gps.location.isValid() && gps.location.age() < 3000;
}

// Só guarda pontos com qualidade mínima: evita o ônibus "pular" no mapa.
bool goodFix() {
  int sats = gps.satellites.isValid() ? (int)gps.satellites.value() : 0;
  float hdop = gps.hdop.isValid() ? gps.hdop.hdop() : 99.9;
  double lat = gps.location.lat(), lon = gps.location.lng();
  if (isnan(lat) || isnan(lon) || (lat == 0.0 && lon == 0.0)) return false;
  return sats >= MIN_SATS && hdop <= MAX_HDOP;
}

void pushFix() {
  FixPt &f = buf[bufHead];
  f.lat = gps.location.lat();
  f.lon = gps.location.lng();
  f.spd = gps.speed.isValid() ? gps.speed.kmph() : 0;
  if (isnan(f.spd) || f.spd < 0) f.spd = 0;
  f.course = gps.course.isValid() ? gps.course.deg() : -1;
  f.hdop = gps.hdop.isValid() ? gps.hdop.hdop() : 99.9;
  f.sats = gps.satellites.isValid() ? gps.satellites.value() : 0;
  f.ts = gpsEpoch();
  f.ms = millis();
  bufHead = (bufHead + 1) % BUF_SIZE;
  if (bufCount < BUF_SIZE) bufCount++;     // se encher, sobrescreve o mais antigo
}

bool sendBuffer() {
  if (bufCount == 0 || WiFi.status() != WL_CONNECTED) return false;
  int n = min(bufCount, 30);               // no máx. 30 pontos por requisição
  int start = (bufHead - bufCount + BUF_SIZE) % BUF_SIZE;
  uint32_t nowMs = millis();

  String body;
  body.reserve(80 + n * 140);
  body = "{\"id\":\"" VEHICLE_ID "\",\"fixes\":[";
  for (int i = 0; i < n; i++) {
    FixPt &f = buf[(start + i) % BUF_SIZE];
    if (i) body += ',';
    body += "{\"lat\":" + String(f.lat, 6) + ",\"lon\":" + String(f.lon, 6) +
            ",\"speed_kmh\":" + String(f.spd, 1) + ",\"sats\":" + String(f.sats) +
            ",\"hdop\":" + String(f.hdop, 1) + ",\"age_ms\":" + String(nowMs - f.ms);
    if (f.course >= 0) body += ",\"course\":" + String(f.course, 0);
    if (f.ts) body += ",\"ts\":" + String(f.ts);
    body += '}';
  }
  body += "]}";

  HTTPClient http;
  // HTTPS (Supabase) leva ~1-3 s só no handshake TLS; em HTTP puro (servidor local) sobra tempo
  http.setConnectTimeout(USE_HTTPS ? 8000 : 2500);
  http.setTimeout(USE_HTTPS ? 10000 : 3000);
  bool ok = USE_HTTPS ? http.begin(secureClient, SERVER_URL) : http.begin(plainClient, SERVER_URL);
  if (!ok) {
    Serial.println("[HTTP] SERVER_URL inválida no config.h");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", API_KEY);
  int code = http.POST(body);
  http.end();

  if (code >= 200 && code < 300) {
    bufCount -= n;
    Serial.printf("[HTTP] enviados %d pontos (restam %d)\n", n, bufCount);
    return true;
  }
  if (code == 400 || code == 413 || code == 422) {
    // o servidor nunca vai aceitar esse lote: descarta para não travar o buffer
    bufCount -= n;
    droppedBatches++;
    Serial.printf("[HTTP] servidor recusou o lote (%d): %d pontos descartados\n", code, n);
    return false;
  }
  if (code == 401) Serial.println("[HTTP] 401: API_KEY do config.h diferente da INGEST_KEY (Supabase) / API_KEY (servidor local)");
  else if (code == 503) Serial.println("[HTTP] 503: rota ainda não cadastrada no servidor (rode tools/push_route.py)");
  else if (code == 404) Serial.println("[HTTP] 404: confira o caminho /api/position no SERVER_URL");
  else if (code < 0) Serial.printf("[HTTP] falhou (%s): servidor ligado? IP certo? mesmo hotspot?\n",
                                   http.errorToString(code).c_str());
  else Serial.printf("[HTTP] falhou: %d\n", code);
  return false;
}

void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (millis() - lastWifiTry < 15000) return;   // dá tempo do hotspot aceitar a conexão
  lastWifiTry = millis();
  Serial.println("[WiFi] reconectando ao hotspot...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void updateLed() {
  if (!hasFreshFix()) digitalWrite(LED_PIN, (millis() / 150) % 2);
  else if (WiFi.status() != WL_CONNECTED) digitalWrite(LED_PIN, (millis() / 700) % 2);
  else digitalWrite(LED_PIN, HIGH);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  // buffer grande: enquanto o POST espera a rede (até ~5 s) o GPS continua chegando
  GPSSerial.setRxBufferSize(4096);
  GPSSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  if (USE_HTTPS) secureClient.setInsecure();   // túnel/nuvem com HTTPS (sem checar certificado)
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);                    // menos latência no hotspot
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  lastWifiTry = millis();
  Serial.println("\nFantasmão GPS iniciado (ESP32 DevKit V1)");
  Serial.printf("Servidor: %s | veículo: %s\n", SERVER_URL, VEHICLE_ID);
}

void loop() {
  while (GPSSerial.available()) gps.encode(GPSSerial.read());

  ensureWifi();
  updateLed();

  // amostra a posição com frequência (bom para trajeto e calibração)...
  if (millis() - lastSample >= SAMPLE_INTERVAL_MS) {
    lastSample = millis();
    if (hasFreshFix()) {
      if (goodFix()) pushFix();
      else discardedFixes++;
    }
  }
  // ...mas só envia ao servidor a cada SEND_INTERVAL_MS, em lote.
  // Se ainda sobrou buffer (ex.: voltou o Wi-Fi), tenta de novo em 3 s.
  bool backlog = bufCount > 30;
  if (millis() - lastSend >= (backlog ? 3000UL : (unsigned long)SEND_INTERVAL_MS)) {
    lastSend = millis();
    sendBuffer();
  }

  // diagnóstico a cada 5 s no Monitor Serial (115200)
  if (millis() - lastDiag > 5000) {
    lastDiag = millis();
    if (gps.charsProcessed() < 10)
      Serial.println("[GPS] NENHUM dado chegando: confira TX do GPS -> D16/RX2, GND comum e alimentação.");
    else if (gps.failedChecksum() > gps.passedChecksum() && gps.passedChecksum() < 10)
      Serial.println("[GPS] dados corrompidos: confira GPS_BAUD (9600) e a fiação.");
    else
      Serial.printf("[GPS] sats=%d hdop=%.1f fix=%s lat=%.6f lon=%.6f vel=%.1fkm/h | WiFi=%s IP=%s | "
                    "buffer=%d descartados=%u\n",
        (int)gps.satellites.value(), gps.hdop.hdop(), hasFreshFix() ? "SIM" : "nao",
        gps.location.lat(), gps.location.lng(), gps.speed.kmph(),
        WiFi.status() == WL_CONNECTED ? "ok" : "off", WiFi.localIP().toString().c_str(),
        bufCount, (unsigned)discardedFixes);
  }
}
