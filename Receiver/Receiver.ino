#include <RadioLib.h>
#include <SPI.h>

// Heltec WiFi LoRa 32 V3.x - LoRa SX1262 pins
#define LORA_NSS 8
#define LORA_SCK 9
#define LORA_MOSI 10
#define LORA_MISO 11
#define LORA_RST 12
#define LORA_BUSY 13
#define LORA_DIO1 14

#define LORA_FREQUENCY 915.0

const uint32_t RX_TIMEOUT_MS = 1000;
const uint32_t LINK_TIMEOUT_MS = 3000;

SX1262 radio = new Module(LORA_NSS, LORA_DIO1, LORA_RST, LORA_BUSY);

uint32_t lastPacketMs = 0;

String jsonValue(const String &json, const String &key) {
  String pattern = "\"" + key + "\":";
  int start = json.indexOf(pattern);
  if (start < 0) {
    return "";
  }

  start += pattern.length();

  if (start < json.length() && json[start] == '"') {
    int end = json.indexOf('"', start + 1);
    if (end < 0) {
      return "";
    }
    return json.substring(start + 1, end);
  }

  int endComma = json.indexOf(',', start);
  int endBrace = json.indexOf('}', start);
  int end = endComma;
  if (end < 0 || (endBrace >= 0 && endBrace < end)) {
    end = endBrace;
  }
  if (end < 0) {
    return "";
  }

  return json.substring(start, end);
}

void haltOnRadioError(int state) {
  Serial.print("LoRa init failed, code: ");
  Serial.println(state);
  while (true) {
    delay(1000);
  }
}

void initRadio() {
  SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_NSS);

  int state = radio.begin(LORA_FREQUENCY, 125.0, 7, 5, RADIOLIB_SX126X_SYNC_WORD_PRIVATE, 14, 8, 1.6);
  if (state != RADIOLIB_ERR_NONE) {
    haltOnRadioError(state);
  }

  Serial.print("LoRa RX OK @ ");
  Serial.print(LORA_FREQUENCY);
  Serial.println(" MHz");
}

void printTelemetry(const String &packet, float rssi, float snr) {
  lastPacketMs = millis();

  Serial.println();
  Serial.println("========== RX TELEMETRY ==========");
  Serial.print("Raw JSON:       ");
  Serial.println(packet);
  Serial.print("Seq:            ");
  Serial.println(jsonValue(packet, "q"));
  Serial.print("Time TX:        ");
  Serial.print(jsonValue(packet, "ms"));
  Serial.println(" ms");
  Serial.print("VESC OK:        ");
  Serial.println(jsonValue(packet, "ok") == "1" ? "YES" : "NO");
  Serial.print("Speed:          ");
  String speedKmh = jsonValue(packet, "kmh");
  if (speedKmh == "null" || speedKmh.length() == 0) {
    Serial.println("not provided by controller");
  } else {
    Serial.print(speedKmh);
    Serial.println(" km/h");
  }
  Serial.print("RPM:            ");
  Serial.println(jsonValue(packet, "rpm"));
  Serial.print("Voltage:        ");
  Serial.print(jsonValue(packet, "v"));
  Serial.println(" V");
  Serial.print("Input current:  ");
  Serial.print(jsonValue(packet, "ci"));
  Serial.println(" A");
  Serial.print("Motor current:  ");
  Serial.print(jsonValue(packet, "cm"));
  Serial.println(" A");
  Serial.print("Duty:           ");
  Serial.println(jsonValue(packet, "d"));
  Serial.print("Temp MOSFET:    ");
  Serial.print(jsonValue(packet, "tf"));
  Serial.println(" C");
  Serial.print("Temp motor:     ");
  Serial.print(jsonValue(packet, "tm"));
  Serial.println(" C");
  Serial.print("Power:          ");
  Serial.print(jsonValue(packet, "p"));
  Serial.println(" W");
  Serial.print("Ah:             ");
  Serial.println(jsonValue(packet, "ah"));
  Serial.print("Wh:             ");
  Serial.println(jsonValue(packet, "wh"));
  Serial.print("Tachometer:     ");
  Serial.println(jsonValue(packet, "tc"));
  Serial.print("LoRa RSSI:      ");
  Serial.print(rssi, 1);
  Serial.println(" dBm");
  Serial.print("LoRa SNR:       ");
  Serial.print(snr, 1);
  Serial.println(" dB");
}

void printLinkTimeoutIfNeeded() {
  static uint32_t lastPrintMs = 0;
  uint32_t now = millis();

  if (lastPacketMs == 0 || now - lastPacketMs <= LINK_TIMEOUT_MS || now - lastPrintMs < LINK_TIMEOUT_MS) {
    return;
  }

  lastPrintMs = now;
  Serial.println();
  Serial.println("Estado: STALE - no llegan paquetes LoRa recientes");
}

void setup() {
  Serial.begin(115200);
  delay(1500);

  Serial.println();
  Serial.println("Receiver - LoRa telemetry monitor");
  Serial.println("Waiting for structured JSON packets...");

  initRadio();
}

void loop() {
  String packet;
  int state = radio.receive(packet, RX_TIMEOUT_MS);

  if (state == RADIOLIB_ERR_NONE) {
    if (packet.startsWith("{\"t\":\"vesc\"")) {
      printTelemetry(packet, radio.getRSSI(), radio.getSNR());
    } else {
      Serial.println();
      Serial.print("INVALID packet: ");
      Serial.println(packet);
    }
    return;
  }

  if (state != RADIOLIB_ERR_RX_TIMEOUT) {
    Serial.print("LoRa RX error: ");
    Serial.println(state);
  }

  printLinkTimeoutIfNeeded();
}
