# TelemetryFlipsky

Sistema de telemetria para Flipsky / FSESC con enlace LoRa, visualizacion en tiempo real y archivo historico por carrera.

El sistema esta compuesto por:

- Dos nodos Heltec WiFi LoRa 32 V3.
- Un controlador Flipsky FSESC 4.12.
- Un backend en Spring Boot.
- Un frontend en React + Vite.
- MongoDB para persistencia.
- Docker Compose para despliegue local.

## Objetivo funcional

Capturar telemetria del controlador, transportarla por LoRa, almacenarla por carrera y mostrarla en vivo en el navegador con una vista inicial de historial, resumen de carrera y descarga CSV.

Las variables que hoy se visualizan en el frontend son:

- Voltaje de bateria.
- Corriente entregada.
- Potencia.
- RPM electricas.
- Velocidad.

Cada muestra guarda timestamp de recepcion y el panel en vivo muestra timestamp por campo para trazabilidad.

## Arquitectura general

```text
FSESC 4.12
  -> Heltec transmisor (Sender.ino)
  -> LoRa SX1262
  -> Heltec receptor (Receiver.ino)
  -> Serial USB
  -> Ingestor serial -> API (Python, host Windows)
  -> Backend Spring Boot
  -> MongoDB
  -> Frontend React
```

## Flujo de funcionamiento

### 1. Sender.ino

El nodo transmisor consulta al FSESC por UART cada 500 ms, construye un paquete JSON compacto y lo transmite por LoRa.

### 2. Receiver.ino

El nodo receptor escucha paquetes LoRa cada 500 ms, valida el JSON y lo imprime por monitor serial.

### 3. Ingestor serial -> API

Un script Python en el host lee el puerto COM del receptor, extrae el JSON y escribe directamente en MongoDB. Esa es la ruta recomendada por simplicidad y baja latencia.

Tambien conserva un modo HTTP opcional para compatibilidad, pero el modo por defecto es `mongo`.

### 4. Backend

Spring Boot valida la carrera activa, normaliza las 5 metricas objetivo, inserta en MongoDB y publica el evento por WebSocket.

Si el WebSocket no entrega eventos en vivo, el frontend usa polling corto al endpoint `latest` para seguir actualizando el panel.

### 5. Frontend

La aplicacion web abre en historial de carreras, permite crear una carrera nueva, ver resumen historico, descargar CSV y entrar al panel en vivo.

## Hardware y componentes

### Componentes principales

- 2 x Heltec WiFi LoRa 32 V3.
- 1 x FSESC 4.12.
- Cables Dupont / JST para UART.
- Antenas LoRa de la banda correcta.
- Cable USB-C para programacion de las Heltec.
- Fuente / bateria del sistema del controlador.
- Multimetro para verificar niveles y continuidad.

### Conexion electrica recomendada

#### FSESC -> Heltec transmisora

```text
FSESC COMM TX/SCL -> Heltec GPIO41 / RX
FSESC COMM RX/SDA -> Heltec GPIO42 / TX
FSESC COMM -      -> Heltec GND
```

Durante las primeras pruebas, la Heltec transmisora debe alimentarse por USB-C.

#### Precauciones

- No aplicar 5 V a GPIO de la Heltec.
- Confirmar siempre el pinout real del FSESC antes de cablear.
- TX siempre a RX y RX a TX.
- Conectar antena antes de transmitir.

## Firmware de las Heltec

### Sender.ino

Responsabilidades:

- Inicializar Serial USB.
- Inicializar UART con el FSESC.
- Leer telemetria por UART.
- Transmitir por LoRa.
- Imprimir diagnostico local.

Parametros actuales relevantes:

- Cadencia: 500 ms.
- UART: 115200.
- LoRa: 915 MHz.
- SF: 7.
- BW: 125 kHz.
- CR: 5.

### Receiver.ino

Responsabilidades:

- Inicializar Serial USB.
- Inicializar LoRa.
- Recibir el JSON.
- Mostrar cada campo de telemetria.
- Reportar RSSI, SNR y timeout de enlace.

Parametros actuales relevantes:

- Cadencia de escucha: 500 ms.
- Timeout de enlace: 2000 ms.
- LoRa: 915 MHz.

## Formato del paquete LoRa

El transmisor genera paquetes JSON compactos con esta estructura base:

```json
{
  "t": "vesc",
  "q": 12,
  "ms": 4200,
  "ok": 1,
  "rpm": 830,
  "kmh": 109.31,
  "v": 48.30,
  "ci": 4.20,
  "cm": 6.80,
  "d": 0.120,
  "tf": 35.4,
  "tm": 32.1,
  "p": 202.9,
  "ah": 0.120,
  "wh": 5.200,
  "tc": 1234,
  "okc": 12,
  "fc": 0
}
```

Campos principales:

- `q`: secuencia de paquete.
- `ms`: tiempo del transmisor en milisegundos.
- `ok`: estado de lectura del FSESC.
- `rpm`: RPM electricas.
- `kmh`: velocidad calculada.
- `v`: voltaje de bateria.
- `ci`: corriente entregada.
- `cm`: corriente de motor.
- `p`: potencia estimada.
- `tf`: temperatura MOSFET.
- `tm`: temperatura motor.

## Base de datos

### Estrategia de almacenamiento

Se usa una coleccion fija para carreras y una coleccion dinamica de telemetria por carrera.

#### Coleccion `races`

Guarda metadatos de carrera:

- `raceCode`
- `name`
- `telemetryCollection`
- `status`
- `startedAt`
- `endedAt`
- `createdAt`
- `updatedAt`

#### Coleccion de telemetria por carrera

Se crea con un nombre como:

```text
tlm_<raceCode>_<timestampUTC>
```

Cada documento guarda:

- `raceId`
- `raceCode`
- `gatewayId`
- `sourceType`
- `seq`
- `deviceMs`
- `receivedAt`
- `metricTimestamps`
- `quality.ok`
- `metrics.batteryVoltageV`
- `metrics.deliveredCurrentA`
- `metrics.powerW`
- `metrics.electricalRpm`
- `metrics.speedKmh`
- `raw`

### Indices

Por cada coleccion de telemetria:

- `seq` unico para deduplicacion.
- `receivedAt` descendente para ultimos registros.

## Backend Spring Boot

### Tecnologias

- Spring Boot 3.5.0.
- Spring Web.
- Spring Validation.
- Spring Data MongoDB.
- Spring WebSocket.
- Spring Actuator.

### Dependencias Maven

El backend usa estas dependencias principales:

- `spring-boot-starter-web`
- `spring-boot-starter-validation`
- `spring-boot-starter-data-mongodb`
- `spring-boot-starter-websocket`
- `spring-boot-starter-actuator`

### Funcionamiento del backend

API principal:

- Crear carrera.
- Listar carreras.
- Finalizar carrera.
- Obtener ultimo punto.
- Obtener historico.
- Obtener resumen historico.
- Descargar CSV.
- Ingestar telemetria.

La ingesta valida que el `raceCode` exista y que la carrera este activa antes de insertar.

### Endpoints

#### Crear carrera

`POST /api/v1/races`

#### Listar carreras

`GET /api/v1/races`

`GET /api/v1/races?status=ACTIVE`

#### Finalizar carrera

`PATCH /api/v1/races/{raceId}/finish`

#### Ultimo dato

`GET /api/v1/races/{raceId}/latest`

#### Historico

`GET /api/v1/races/{raceId}/telemetry?limit=300`

#### Resumen historico

`GET /api/v1/races/{raceId}/summary`

#### CSV completo

`GET /api/v1/races/{raceId}/telemetry.csv`

#### Ingesta

`POST /api/v1/ingest/telemetry`

## Frontend React

### Tecnologias

- React 18.
- Vite.
- `@stomp/stompjs` para WebSocket STOMP.

### Funcionamiento del frontend

La pantalla inicial muestra el historial de carreras con dos acciones:

- Ver resumen historico en modal.
- Abrir panel en vivo si la carrera esta activa.

Desde el historial tambien se puede crear una nueva carrera. Al crearla, la UI cambia al panel en vivo.

En el panel en vivo se muestra:

- Cinco tarjetas de telemetria.
- Timestamp por campo.
- Estado de conexion.
- Resumen de maximos y promedios.
- Boton `Finalizar Carrera`.

### Variables de entorno frontend

- `VITE_API_BASE_URL`
- `VITE_WS_URL`

## WebSocket

### Endpoint

- `ws://localhost:3000/ws`

### Topic por carrera

- `/topic/races/{raceCode}`

El backend publica cada muestra valida para que el frontend actualice el panel en vivo sin hacer polling.

## Ingestor serial -> API

### Proposito

Este script es el puente mas rapido y de menor latencia para los inserts mientras el receptor siga publicando por Serial USB desde Windows.

### Archivo

- `ingestor/serial_to_api.py`

### Librerias Python

#### `pyserial`

- Repositorio: https://github.com/pyserial/pyserial
- Instalacion: `pip install pyserial`

#### `requests`

- Repositorio: https://github.com/psf/requests
- Instalacion: `pip install requests`

#### `pymongo`

- Repositorio: https://github.com/mongodb/mongo-python-driver
- Instalacion: `pip install pymongo`

### Funcionamiento

1. Lee lineas del puerto COM.
2. Busca un bloque JSON valido.
3. Verifica que `t == "vesc"`.
4. Inserta directamente en la coleccion de telemetria asociada a la carrera dentro de MongoDB.

### Modos

- `mongo`: modo recomendado. Inserta directamente en MongoDB y evita la latencia del paso HTTP.
- `api`: conserva el flujo HTTP anterior por compatibilidad.

### Uso

```powershell
cd ingestor
python -m pip install -r requirements.txt
python serial_to_api.py --port COM5 --race-code RACE-001 --mode mongo --mongo-url mongodb://localhost:27017/telemetry_flipsky
```

Parametros utiles:

- `--mode mongo` es la ruta recomendada.
- `--mode api` mantiene el POST al backend si lo necesitas.
- `--mongo-url` debe apuntar al mismo MongoDB que usa el backend.

## Librerias y como se instalan

### Arduino / firmware

#### RadioLib

- Repositorio: https://github.com/jgromes/RadioLib
- Instalacion: disponible en Arduino Library Manager.

#### VescUart

- Repositorio: https://github.com/SolidGeek/VescUart
- Instalacion: manual desde GitHub o agregandola como dependencia en PlatformIO.
- No se asume disponible en Arduino Library Manager.

### Web / backend

#### Spring Boot

- Repositorio: https://github.com/spring-projects/spring-boot
- Instalacion: via Maven.

#### React

- Repositorio: https://github.com/facebook/react
- Instalacion: `npm install`

#### Vite

- Repositorio: https://github.com/vitejs/vite
- Instalacion: `npm install`

#### STOMP JS

- Repositorio: https://github.com/stomp-js/stompjs
- Instalacion: `npm install @stomp/stompjs`

#### MongoDB

- Repositorio: https://github.com/mongodb/mongo
- Instalacion: como contenedor Docker o instalacion local.

### Docker

#### Mongo Express

- Repositorio: https://github.com/mongo-express/mongo-express

## Docker Compose

Servicios incluidos:

- `mongodb`
- `backend`
- `frontend`
- `mongo-express`

Levantado recomendado en Windows:

```powershell
.\Start-TelemetryApp.ps1
```

El script abre Docker Desktop desde la ruta default de Windows, espera a que Docker Engine este listo y levanta el stack con Compose.

Si los contenedores ya estan construidos y quieres iniciar mas rapido:

```powershell
.\Start-TelemetryApp.ps1 -NoBuild
```

Levantado manual:

```powershell
docker compose up --build
```

Puertos:

- Frontend: `http://localhost:3000`
- Backend: `http://localhost:8080`
- MongoDB: `mongodb://localhost:27017`
- Mongo Express: `http://localhost:8081`

## Modos de prueba

### Flujo rapido de validacion

1. Iniciar MongoDB y backend.
2. Crear una carrera desde el frontend o via API.
3. Correr el receptor e ingestor.
4. Confirmar que llegan paquetes al panel en vivo.
5. Verificar resumen historico y exportacion CSV.

### Cadencia esperada

- Telemetria LoRa: cada 500 ms.
- Promedio de dashboard: ventana visual actualizada cada 10 s.

## Estado actual del proyecto

Implementado:

- Sender y Receiver funcionales.
- Backend con carreras, ingesta, resumen y CSV.
- Frontend con historial primero, modal y panel en vivo.
- Boton `Finalizar Carrera`.
- Ingestor serial -> API para Windows.
- Docker Compose completo.

Pendiente opcional:

- Graficas historicas de 1, 5 y 15 minutos.
- Mejoras de observabilidad.
- Pruebas de carga y latencia.

## Estructura de carpetas

```text
TelemetryFlipsky/
  backend/
  frontend/
  ingestor/
  Receiver/
  Sender/
  docker-compose.yml
  README.md
```
