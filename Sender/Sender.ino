#include <RadioLib.h>
#include <SPI.h>
#include <VescUart.h>

// Heltec WiFi LoRa 32 V3.x - LoRa SX1262 pins
#define LORA_NSS 8
#define LORA_SCK 9
#define LORA_MOSI 10
#define LORA_MISO 11
#define LORA_RST 12
#define LORA_BUSY 13
#define LORA_DIO1 14

// ESP32-S3 UART hacia FSESC 4.12
#define VESC_RX_PIN 41
#define VESC_TX_PIN 42

#define LORA_FREQUENCY 915.0
#define VESC_BAUDRATE 115200

const uint32_t TELEMETRY_INTERVAL_MS = 500;
const float ELECTRICAL_RPM_PER_MECHANICAL_RPM = 50.0;
const float WHEEL_DIAMETER_IN = 27.5;

VescUart VESC;
SX1262 radio = new Module(LORA_NSS, LORA_DIO1, LORA_RST, LORA_BUSY);

uint32_t packetSeq = 0;
uint32_t lastTelemetryMs = 0;
uint32_t vescOkCount = 0;
uint32_t vescFailCount = 0;

float mechanicalRpmFromElectricalRpm(float electricalRpm) {
  return electricalRpm / ELECTRICAL_RPM_PER_MECHANICAL_RPM;
}

float wheelCircumferenceMeters() {
  return WHEEL_DIAMETER_IN * 0.0254 * PI;
}

float speedKmhFromElectricalRpm(float electricalRpm) {
  float mechanicalRpm = mechanicalRpmFromElectricalRpm(electricalRpm);
  return mechanicalRpm * wheelCircumferenceMeters() * 60.0 / 1000.0;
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

  Serial.print("LoRa TX OK @ ");
  Serial.print(LORA_FREQUENCY);
  Serial.println(" MHz");
}

String buildTelemetryJson(bool validVescData) {
  float rpm = validVescData ? VESC.data.rpm : 0.0;
  float voltage = validVescData ? VESC.data.inpVoltage : 0.0;
  float inputCurrent = validVescData ? VESC.data.avgInputCurrent : 0.0;
  float motorCurrent = validVescData ? VESC.data.avgMotorCurrent : 0.0;
  float duty = validVescData ? VESC.data.dutyCycleNow : 0.0;
  float tempMosfet = validVescData ? VESC.data.tempMosfet : 0.0;
  float tempMotor = validVescData ? VESC.data.tempMotor : 0.0;
  float power = voltage * inputCurrent;
  float speedKmh = validVescData ? speedKmhFromElectricalRpm(rpm) : 0.0;
  float ampHours = validVescData ? VESC.data.ampHours : 0.0;
  float wattHours = validVescData ? VESC.data.wattHours : 0.0;
  long tachometer = validVescData ? VESC.data.tachometer : 0;

  char packet[256];
  snprintf(
      packet,
      sizeof(packet),
      "{\"t\":\"vesc\",\"q\":%lu,\"ms\":%lu,\"ok\":%u,"
      "\"rpm\":%.0f,\"kmh\":%.2f,\"v\":%.2f,"
      "\"ci\":%.2f,\"cm\":%.2f,\"d\":%.3f,"
      "\"tf\":%.1f,\"tm\":%.1f,\"p\":%.1f,"
      "\"ah\":%.3f,\"wh\":%.3f,\"tc\":%ld,\"okc\":%lu,\"fc\":%lu}",
      static_cast<unsigned long>(packetSeq),
      static_cast<unsigned long>(millis()),
      validVescData ? 1 : 0,
      rpm,
      speedKmh,
      voltage,
      inputCurrent,
      motorCurrent,
      duty,
      tempMosfet,
      tempMotor,
      power,
      ampHours,
      wattHours,
      tachometer,
      static_cast<unsigned long>(vescOkCount),
      static_cast<unsigned long>(vescFailCount));

  return String(packet);
}

void printLocalTelemetry(bool validVescData, const String &packet, int radioState) {
  Serial.println();
  Serial.println("========== TX TELEMETRY ==========");
  Serial.print("VESC:       ");
  Serial.println(validVescData ? "OK" : "NO DATA");
  Serial.print("LoRa:       ");
  Serial.println(radioState == RADIOLIB_ERR_NONE ? "SENT" : String("ERROR ") + radioState);
  Serial.print("Packet:     ");
  Serial.println(packet);

  if (!validVescData) {
    return;
  }

  Serial.print("RPM:        ");
  Serial.println(VESC.data.rpm);
  Serial.print("Mech RPM:   ");
  Serial.println(mechanicalRpmFromElectricalRpm(VESC.data.rpm), 2);
  Serial.print("Speed:      ");
  Serial.print(speedKmhFromElectricalRpm(VESC.data.rpm), 2);
  Serial.println(" km/h");
  Serial.print("Voltage:    ");
  Serial.print(VESC.data.inpVoltage, 2);
  Serial.println(" V");
  Serial.print("Current in: ");
  Serial.print(VESC.data.avgInputCurrent, 2);
  Serial.println(" A");
  Serial.print("Current m:  ");
  Serial.print(VESC.data.avgMotorCurrent, 2);
  Serial.println(" A");
}

void setup() {
  Serial.begin(115200);
  delay(1500);

  Serial.println();
  Serial.println("Sender - FSESC 4.12 to LoRa");
  Serial.println("FSESC COMM TX/SCL -> Heltec GPIO41 / RX");
  Serial.println("FSESC COMM RX/SDA -> Heltec GPIO42 / TX");
  Serial.println("FSESC COMM -      -> Heltec GND");

  Serial2.begin(VESC_BAUDRATE, SERIAL_8N1, VESC_RX_PIN, VESC_TX_PIN);
  VESC.setSerialPort(&Serial2);

  initRadio();
}

void loop() {
  uint32_t now = millis();
  if (now - lastTelemetryMs < TELEMETRY_INTERVAL_MS) {
    return;
  }
  lastTelemetryMs = now;
  packetSeq++;

  bool validVescData = VESC.getVescValues();
  if (validVescData) {
    vescOkCount++;
  } else {
    vescFailCount++;
  }

  String packet = buildTelemetryJson(validVescData);
  int state = radio.transmit(packet);

  printLocalTelemetry(validVescData, packet, state);
}
