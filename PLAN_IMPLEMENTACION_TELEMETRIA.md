# Plan de implementacion - Modulo de telemetria LoRa/WiFi

## Objetivo

Construir un modulo de telemetria usando dos tarjetas Heltec WiFi LoRa V3.2 y un controlador FSESC 4.12.

El primer hito es recibir y organizar datos del FSESC en el monitor serial del receptor:

```text
FSESC 4.12 -> Heltec transmisor -> LoRa -> Heltec receptor -> Monitor serial
```

Despues de validar esta cadena, se construira una app web para visualizar la telemetria de forma mas amigable. El diseno debe quedar preparado para migrar de LoRa a WiFi si el enlace LoRa presenta problemas.

## Componentes

- 2 x Heltec WiFi LoRa V3.2.
- 1 x FSESC 4.12.
- Cable USB-C para programar cada Heltec.
- Cable mini/micro USB para configurar el FSESC, segun version del controlador.
- Cables Dupont/JST para UART entre FSESC y Heltec transmisora.
- Antenas LoRa correspondientes a la banda de cada placa.
- Fuente/bateria del sistema del FSESC.
- Multimetro para verificar niveles y continuidad.

## Arquitectura inicial

### Nodo transmisor

La primera Heltec se conecta al FSESC 4.12 por UART.

Funciones:

- Consultar datos del FSESC por UART.
- Convertir los datos a un paquete de telemetria.
- Transmitir el paquete por LoRa.
- Imprimir informacion de depuracion por USB serial.

### Nodo receptor

La segunda Heltec recibe los paquetes LoRa.

Funciones:

- Escuchar paquetes LoRa.
- Validar y parsear los datos recibidos.
- Mostrar la informacion organizada en el monitor serial.
- Mostrar RSSI, SNR, contador de paquetes y estado del enlace.

## Conexion electronica

### Pinout confirmado del controlador FSESC

Segun la imagen local `Pinout controller.jpg`, el controlador trae un conector marcado como `3. COMM`. Ese es el conector que se usara para UART.

Orden de pines mostrado para `3. COMM`:

```text
5.5V
3.3V
-
ADC
TX/SCL
RX/SDA
ADC2
```

Para telemetria UART se usaran solamente:

```text
COMM TX/SCL -> RX de Heltec
COMM RX/SDA -> TX de Heltec
COMM -      -> GND de Heltec
```

No conectar `5.5V` ni `3.3V` en la primera prueba. La Heltec transmisora debe alimentarse por USB-C mientras se valida comunicacion.

### Conexion UART FSESC -> Heltec transmisora

Conexion recomendada para pruebas iniciales:

```text
FSESC COMM TX/SCL -> Heltec GPIO41 / RX
FSESC COMM RX/SDA -> Heltec GPIO42 / TX
FSESC COMM -      -> Heltec GND
```

Alimentacion recomendada durante pruebas:

```text
Heltec transmisora -> USB-C desde computador
FSESC              -> su fuente/bateria normal de pruebas
```

Solo unir GND, TX y RX durante la primera etapa. Despues de validar comunicacion y estabilidad, se puede evaluar alimentar la Heltec desde el BEC de 5 V del FSESC.

### Alimentacion desde el FSESC

El FSESC 4.12 suele incluir BEC de 5 V. Si se decide alimentar la Heltec desde el FSESC:

```text
FSESC 5V/BEC -> Heltec 5V/VIN
FSESC GND    -> Heltec GND
```

Antes de hacerlo:

- Medir el voltaje real del BEC con multimetro.
- Verificar que sea estable.
- Confirmar que no supere 5 V.
- Probar primero sin motor o sin carga fuerte.

### Precauciones electricas

- Los GPIO de la Heltec trabajan a 3.3 V.
- No aplicar 5 V a pines RX/TX/GPIO.
- Confirmar el pinout real del conector UART del FSESC antes de cablear.
- TX siempre debe ir a RX y RX siempre debe ir a TX.
- Todas las tierras deben estar en comun cuando exista comunicacion UART.
- Usar antena LoRa conectada antes de transmitir.
- Evitar cables UART largos cerca de fases del motor o cables de bateria.

## Pines propuestos en Heltec transmisora

Para UART hacia el FSESC:

```cpp
#define VESC_RX_PIN 41  // RX de Heltec, conectado al TX del FSESC
#define VESC_TX_PIN 42  // TX de Heltec, conectado al RX del FSESC
```

Pines que se recomienda evitar para UART del FSESC:

- GPIO 8 a GPIO 14: usados por el radio LoRa SX1262.
- GPIO 17 y GPIO 18: usados por OLED integrado.
- GPIO 43 y GPIO 44: asociados a USB serial/debug.
- GPIO 0, GPIO 45 y GPIO 46: pines sensibles de arranque o con restricciones.

## Pines LoRa Heltec WiFi LoRa V3

Segun el pinout local y referencias de Heltec, el radio LoRa usa:

```text
LoRa NSS   -> GPIO 8
LoRa SCK   -> GPIO 9
LoRa MOSI  -> GPIO 10
LoRa MISO  -> GPIO 11
LoRa RST   -> GPIO 12
LoRa BUSY  -> GPIO 13
LoRa DIO1  -> GPIO 14
```

Estos pines deben reservarse para la libreria LoRa.

## Datos de telemetria objetivo

Datos minimos para la primera version:

```text
timestamp
numero de paquete
rpm
voltaje de entrada / bateria
corriente
duty cycle
temperatura MOSFET
Ah consumidos
Wh consumidos
RSSI LoRa
SNR LoRa
estado del enlace
```

Datos deseables para versiones siguientes:

```text
temperatura del motor
corriente de entrada
corriente de motor
tacometro absoluto
errores del VESC
paquetes perdidos
latencia aproximada
estado de bateria del transmisor
```

## Formato de paquete LoRa inicial

Version actual: se usa JSON compacto para mantener estructura compatible con una futura app web/MongoDB sin exceder facilmente el payload LoRa.

Ejemplo:

```json
{"t":"vesc","q":12,"ms":4200,"ok":1,"rpm":830,"kmh":109.31,"v":48.30,"ci":4.20,"cm":6.80,"d":0.120,"tf":35.4,"tm":32.1,"p":202.9,"ah":0.120,"wh":5.200,"tc":1234,"okc":12,"fc":0}
```

Campos:

```text
t    -> tipo de paquete, "vesc"
q    -> secuencia
ms   -> tiempo del transmisor en milisegundos
ok   -> 1 si la lectura VESC fue valida
rpm  -> eRPM reportadas directamente por VESC
kmh  -> velocidad calculada a partir de RPM mecanicas y rueda de 27.5 pulgadas
v    -> voltaje de entrada
ci   -> corriente de entrada
cm   -> corriente de motor
d    -> duty cycle, 0.0 a 1.0
tf   -> temperatura MOSFET
tm   -> temperatura motor
p    -> potencia aproximada, voltaje * corriente de entrada
ah   -> Ah consumidos
wh   -> Wh consumidos
tc   -> tacometro
okc  -> lecturas VESC exitosas
fc   -> lecturas VESC fallidas
```

Nota sobre velocidad:

- El VESC entrega RPM electricas.
- Se usa la relacion del sistema:

```text
50 eRPM = 1 RPM mecanica
```

Se calcula:

```text
rpm_mecanica = rpm_electrica / 50
diametro_rueda = 27.5 in
circunferencia_m = 27.5 * 0.0254 * PI
velocidad_kmh = rpm_mecanica * circunferencia_m * 60 / 1000
```

- Esta relacion debe validarse de nuevo si cambia motor, configuracion de polos, rueda o relacion mecanica.

## Salida esperada en monitor serial del receptor

```text
========== TELEMETRIA ==========
Paquete:       152
Tiempo TX:     30422 ms
RPM:           3180
Voltaje:       47.8 V
Corriente:     12.4 A
Duty:          36 %
Temp MOSFET:   42.1 C
Ah:            1.28
Wh:            61.4
LoRa RSSI:     -74 dBm
LoRa SNR:      8.5 dB
Estado:        OK
```

## Configuracion LoRa inicial

La frecuencia depende de la version exacta de las placas y antenas:

```text
915.0 MHz -> placas/antenas 902-928 MHz
868.0 MHz -> placas/antenas 863-870 MHz
433.0 MHz -> placas/antenas 433 MHz
```

Configuracion inicial recomendada:

```text
Bandwidth:        125 kHz
Spreading factor: 7
Coding rate:      5
TX power:         14 a 17 dBm para pruebas de banco
Intervalo:        2 a 5 paquetes por segundo
```

Notas:

- Confirmar la banda real de las placas antes de transmitir.
- Siempre conectar antena antes de enviar paquetes.
- Comenzar con potencia moderada en pruebas cercanas.

## Plan de firmware

Se usara PlatformIO preferiblemente, con dos firmwares separados:

```text
Sender
Receiver
```

### Librerias sugeridas

Dependencias declaradas en `Sender/platformio.ini`:

```ini
lib_deps =
    jgromes/RadioLib@^7.1.1
    https://github.com/SolidGeek/VescUart.git
```

Uso:

- `RadioLib`: manejo del radio LoRa SX1262 de la Heltec.
- `VescUart`: comunicacion UART con el FSESC/VESC.
- `ArduinoJson`: se deja fuera por ahora; no es necesario para la primera version CSV.

Configuracion actual del proyecto `Sender`:

```ini
[env:heltec_wifi_lora_32_V3]
platform = espressif32
board = heltec_wifi_lora_32_V3
framework = arduino
monitor_speed = 115200
upload_speed = 921600

lib_deps =
    jgromes/RadioLib@^7.1.1
    https://github.com/SolidGeek/VescUart.git

build_flags =
    -D LORA_FREQUENCY=915.0
    -D VESC_BAUDRATE=115200
```

Si las placas son de 868 MHz o 433 MHz, cambiar `LORA_FREQUENCY` antes de compilar.

### Firmware transmisor

Responsabilidades:

- Inicializar USB serial.
- Inicializar UART hacia el FSESC a 115200 baudios.
- Inicializar radio LoRa.
- Consultar telemetria del FSESC periodicamente.
- Crear un paquete CSV.
- Transmitir el paquete por LoRa.
- Reportar errores locales por serial.

Estado actual:

- Proyecto creado en `Sender`.
- `platformio.ini` configurado con Heltec WiFi LoRa 32 V3.
- Dependencias declaradas.
- `src/main.cpp` reemplazado por un firmware inicial de transmisor.
- UART FSESC configurado en GPIO41/GPIO42.
- LoRa configurado con pines SX1262 de Heltec V3.
- Envio de paquetes `TLM` cada 250 ms.
- Si no hay datos del FSESC, el transmisor sigue enviando paquetes con bandera `validVescData = 0` para validar el enlace LoRa.
- El paquete incluye diagnostico UART: lecturas FSESC exitosas, fallidas y bytes pendientes en el buffer RX.

Flujo:

```text
setup()
  iniciar Serial USB
  iniciar UART VESC
  iniciar LoRa
  imprimir estado inicial

loop()
  cada 200 ms:
    consultar datos del FSESC
    si hay datos validos:
      crear paquete TLM
      enviar por LoRa
      imprimir resumen local
    si falla:
      imprimir error de lectura VESC
```

### Firmware receptor

Responsabilidades:

- Inicializar USB serial.
- Inicializar radio LoRa.
- Esperar paquetes.
- Validar que comiencen con `TLM`.
- Parsear campos CSV.
- Imprimir bloque ordenado en monitor serial.
- Imprimir RSSI y SNR.

Estado actual:

- Proyecto creado en `Receiver`.
- `platformio.ini` configurado con Heltec WiFi LoRa 32 V3.
- Dependencia `RadioLib` declarada.
- `src/main.cpp` reemplazado por un firmware inicial de receptor.
- LoRa configurado con los mismos pines y parametros del transmisor.
- Recepcion de paquetes `TLM`.
- Parseo CSV de la telemetria.
- Impresion organizada en monitor serial.
- Conteo simple de paquetes perdidos usando `seq`.
- Deteccion de enlace `STALE` si no llegan paquetes recientes.
- Timeout de recepcion LoRa configurado en 1000 ms para evitar paquetes CSV truncados.
- Impresion de diagnostico FSESC: `FSESC OK`, `FSESC fallos` y `FSESC RX buf`.

Flujo:

```text
setup()
  iniciar Serial USB
  iniciar LoRa
  imprimir cabecera

loop()
  esperar paquete LoRa
  si llega paquete:
    leer RSSI/SNR
    parsear paquete
    imprimir telemetria organizada
  si paquete invalido:
    imprimir advertencia
```

## Modelo de datos comun

Aunque al inicio se use CSV, conviene mantener internamente una estructura comun:

```cpp
struct TelemetryFrame {
  uint32_t seq;
  uint32_t timestampMs;
  float rpm;
  float voltage;
  float current;
  float duty;
  float tempMosfet;
  float ampHours;
  float wattHours;
};
```

Esto facilitara migrar de LoRa a WiFi o a una app web sin cambiar toda la logica.

## Ruta de implementacion

### Fase 1 - Validar placas Heltec

Objetivo:

- Programar ambas Heltec desde PlatformIO.
- Confirmar salida por monitor serial.
- Confirmar que cada placa arranca correctamente.

Prueba:

```text
Serial.println("Heltec OK");
```

Resultado esperado:

- Ambas placas imprimen mensajes por USB serial.

Estado:

- [x] Proyecto `Sender` creado.
- [x] Dependencias declaradas en `Sender/platformio.ini`.
- [x] Firmware inicial del transmisor creado.
- [ ] Compilar desde PlatformIO.
- [ ] Subir a la Heltec transmisora.
- [ ] Abrir monitor serial a 115200 baudios.

### Fase 2 - Validar enlace LoRa simple

Objetivo:

- Una Heltec transmite mensajes de prueba.
- La otra Heltec los recibe e imprime.

Mensaje de prueba:

```text
HELLO,seq,ms
```

Resultado esperado:

```text
RX: HELLO,42,10500
RSSI: -70 dBm
SNR: 8.2 dB
```

Estado:

- [x] Proyecto `Receiver` creado.
- [x] Dependencias declaradas en `Receiver/platformio.ini`.
- [x] Firmware inicial del receptor creado.
- [x] Compilar desde PlatformIO.
- [x] Subir a la Heltec receptora.
- [x] Abrir monitor serial a 115200 baudios.
- [x] Ver paquetes `TLM`.
- [x] Ver RSSI/SNR.

Resultado observado:

```text
LoRa RX OK @ 915.00 MHz
Paquetes TLM consecutivos recibidos
RSSI aproximado: -27 a -29 dBm
SNR aproximado: 12.0 a 13.3 dB
Perdidos: 0
Datos FSESC: NO DATA
Estado: LINK OK / FSESC NO DATA
```

Conclusion:

- Enlace LoRa validado.
- Frecuencia, pines LoRa, RadioLib y formato `TLM` funcionando.
- El siguiente bloqueo esperado es solamente la lectura UART del FSESC.

### Fase 3 - Validar UART con FSESC

Objetivo:

- Conectar Heltec transmisora al FSESC por UART.
- Leer datos usando VescUart.
- Imprimirlos localmente por USB serial.

Proyecto auxiliar creado:

```text
SenderDebugger
```

Proposito:

- Aislar la comunicacion UART con el Flipsky/FSESC.
- No usa LoRa.
- Imprime por monitor serial todos los datos decodificados por `VescUart`.
- Imprime contadores de lecturas exitosas/fallidas.
- Si no decodifica datos, muestra diagnostico y bytes crudos disponibles en RX.

Configuracion:

```ini
[env:heltec_wifi_lora_32_V3]
platform = espressif32
board = heltec_wifi_lora_32_V3
framework = arduino
monitor_speed = 115200

lib_deps =
    https://github.com/SolidGeek/VescUart.git

build_flags =
    -D VESC_BAUDRATE=115200
    -D VESC_RX_PIN=41
    -D VESC_TX_PIN=42
```

Conexion para `SenderDebugger`:

```text
FSESC COMM TX/SCL -> Heltec GPIO41 / RX
FSESC COMM RX/SDA -> Heltec GPIO42 / TX
FSESC COMM -      -> Heltec GND
```

No conectar `COMM 5.5V` ni `COMM 3.3V` durante esta prueba.

Resultado esperado:

```text
RPM: 0
Voltage: 48.2 V
Current: 0.0 A
Temp MOSFET: 31.5 C
```

### Fase 4 - Integrar FSESC + LoRa

Objetivo:

- El transmisor lee datos reales del FSESC.
- El transmisor envia paquete `TLM`.
- El receptor recibe y muestra datos organizados.

Resultado esperado:

```text
========== TELEMETRIA ==========
Paquete:       1
Tiempo TX:     1200 ms
RPM:           0
Voltaje:       48.2 V
Corriente:     0.0 A
Duty:          0 %
Temp MOSFET:   31.5 C
Ah:            0.00
Wh:            0.00
LoRa RSSI:     -68 dBm
LoRa SNR:      9.0 dB
Estado:        OK
```

### Fase 5 - Robustecer protocolo

Objetivo:

- Agregar contador de paquetes perdidos.
- Agregar checksum simple.
- Detectar timeouts.
- Marcar estado `OK`, `STALE`, `INVALID` o `NO DATA`.

Estados sugeridos:

```text
OK       -> paquetes validos llegando normalmente
STALE    -> ultimo paquete valido tiene mas de X ms
INVALID  -> paquete recibido pero mal formado
NO DATA  -> aun no se ha recibido telemetria valida
```

### Fase 6 - Preparar app web

Objetivo futuro:

- Reutilizar `TelemetryFrame`.
- Cambiar salida del receptor de monitor serial a servidor web local o WebSocket.
- Mantener LoRa como enlace entre vehiculo/controlador y estacion base.

Arquitectura futura:

```text
FSESC -> Heltec TX -> LoRa -> Heltec RX -> WiFi/WebSocket -> App Web
```

## Riesgos principales

### Pinout del FSESC

El conector UART exacto del FSESC debe confirmarse antes de cablear. El riesgo mas alto es invertir pines o aplicar voltajes incorrectos.

Mitigacion:

- Revisar manual/pinout del modelo exacto.
- Medir GND y 5 V con multimetro.
- Identificar TX/RX antes de conectar.

### Niveles logicos

La Heltec usa GPIO de 3.3 V. Un nivel de 5 V en RX puede danar la placa.

Mitigacion:

- Confirmar que UART del FSESC sea 3.3 V.
- Si no se confirma, usar divisor resistivo o level shifter.

### Ruido electrico

El ESC y el motor pueden introducir ruido en la comunicacion.

Mitigacion:

- Mantener cables UART cortos.
- Separar cables de senal de cables de fase/bateria.
- Usar tierra comun firme.
- Evaluar alimentacion separada para Heltec si aparecen resets.

### Compatibilidad de firmware VESC

Algunas librerias UART funcionan mejor con versiones especificas de firmware VESC.

Mitigacion:

- Primero leer datos basicos.
- Si falla, verificar baudrate, firmware y configuracion UART en VESC Tool.
- Habilitar UART en la configuracion del FSESC.

### Banda LoRa incorrecta

Transmitir en una banda equivocada puede ser ilegal o simplemente no funcionar bien.

Mitigacion:

- Confirmar frecuencia de placa y antena.
- Configurar ambos nodos con la misma frecuencia.

## Checklist inicial

- [ ] Instalar PlatformIO.
- [ ] Confirmar banda de las Heltec: 433, 868 o 915 MHz.
- [ ] Confirmar pinout UART del FSESC 4.12.
- [ ] Programar prueba serial en ambas Heltec.
- [ ] Programar prueba LoRa simple.
- [ ] Verificar RSSI/SNR en receptor.
- [ ] Conectar UART FSESC -> Heltec transmisora.
- [ ] Leer telemetria local del FSESC.
- [ ] Enviar telemetria por LoRa.
- [ ] Mostrar telemetria organizada en monitor serial receptor.

## Referencias

- Heltec WiFi LoRa 32 V3: https://heltec.org/project/wifi-lora-32-v3/
- Documentacion Heltec WiFi LoRa 32: https://docs.heltec.org/en/node/esp32/wifi_lora_32/index.html
- Flipsky/FSESC 4.12 documentation: https://momobot.readthedocs.io/en/latest/bonus/vesc_doc.html
- Libreria VescUart: https://github.com/SolidGeek/VescUart
