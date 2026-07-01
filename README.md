# TelemetryFlipsky

Panel de visualización en carrera para telemetría Flipsky usando:

- Backend: Spring Boot
- Frontend: React + Vite
- Base de datos: MongoDB
- Tiempo real: WebSocket (STOMP)
- Orquestación: Docker Compose

## Estructura nueva

- backend: API Spring Boot, gestión de carreras e ingesta de telemetría.
- frontend: Dashboard React con 5 métricas en vivo.
- docker-compose.yml: Stack completo (MongoDB, backend, frontend, mongo-express).

## Datos visualizados (frontend)

- Voltaje de batería
- Corriente entregada
- Potencia
- RPM eléctricas
- Velocidad

Cada campo se muestra con timestamp asociado para trazabilidad en tiempo real.

## Arquitectura de almacenamiento

Se implementó el enfoque solicitado: una colección de telemetría por carrera.

- Colección fija races con metadatos de carrera.
- Colección dinámica por carrera: tlm_<raceCode>_<timestampUTC>.
- Índices por colección de telemetría:
  - seq único (deduplicación)
  - receivedAt descendente (lectura reciente)

## Levantar todo con Docker

Desde la raíz del repo:

```powershell
docker compose up --build
```

Servicios:

- Frontend: http://localhost:3000
- Backend: http://localhost:8080
- MongoDB: mongodb://localhost:27017
- Mongo Express: http://localhost:8081

## API base

### Crear carrera

POST /api/v1/races

```json
{
  "raceCode": "RACE-001",
  "name": "Carrera Clasificatoria"
}
```

### Listar carreras

GET /api/v1/races
GET /api/v1/races?status=ACTIVE

### Finalizar carrera

PATCH /api/v1/races/{raceId}/finish

### Ingestar telemetría

POST /api/v1/ingest/telemetry

```json
{
  "raceCode": "RACE-001",
  "gatewayId": "receiver-heltec-1",
  "payload": {
    "t": "vesc",
    "q": 12,
    "ms": 4200,
    "ok": 1,
    "rpm": 830,
    "kmh": 109.31,
    "v": 48.30,
    "ci": 4.20,
    "p": 202.9
  }
}
```

### Último dato por carrera

GET /api/v1/races/{raceId}/latest

### Histórico por carrera

GET /api/v1/races/{raceId}/telemetry?limit=300

### Resumen histórico por carrera (máximos y promedios)

GET /api/v1/races/{raceId}/summary

### Exportar telemetría completa CSV

GET /api/v1/races/{raceId}/telemetry.csv

## Tiempo real (WebSocket)

- Endpoint: ws://localhost:3000/ws
- Topic por carrera: /topic/races/{raceCode}

## Estado actual de implementación

Completado en esta etapa:

- Backend funcional para Sprint 1 (carreras + ingesta + latest/histórico + summary + CSV).
- Publicación en WebSocket por carrera.
- Frontend con flujo de historial primero:
  - Menú de carreras históricas
  - Modal de resumen por carrera (máximos/promedios)
  - Descarga CSV por carrera
  - Crear carrera -> navega al panel en vivo
  - Botón Finalizar Carrera dentro del panel en vivo
- Cards en vivo de las 5 métricas con timestamp por campo.
- Contenerización completa de backend, frontend y MongoDB.

Pendiente en siguiente etapa:

- Adaptador serial -> HTTP para conectar Receiver.ino en tiempo real.
- Gráficas temporales (1, 5, 15 min).
- Endurecimiento de errores y pruebas de carga.

## Ingestor serial -> API (rápido para Windows)

Se agregó un puente en host para leer el JSON del receptor por COM y enviarlo al backend.

- Script: ingestor/serial_to_api.py
- Dependencias: ingestor/requirements.txt

Flujo:

1. Receiver.ino imprime líneas por serial (incluyendo JSON de telemetría).
2. El script detecta el bloque JSON, valida que t=vesc y lo reenvía al backend.
3. El backend inserta en Mongo y publica por WebSocket al frontend.

Preparación:

```powershell
cd ingestor
python -m pip install -r requirements.txt
```

Ejecución:

```powershell
python serial_to_api.py --port COM5 --race-code RACE-001 --backend-url http://localhost:8080
```

Opciones útiles:

- --baudrate 115200
- --gateway-id receiver-heltec-1
- --read-timeout 1.0
- --post-timeout 3.0
- --reconnect-delay 2.0

Nota:

- Antes de correr el ingestor, crea la carrera con POST /api/v1/races.
- Si tu backend está detrás del frontend (nginx en 3000), usa backend-url http://localhost:8080 para ingesta directa.
