import argparse
import json
import logging
import sys
import time
from dataclasses import dataclass
from typing import Optional

from pymongo import MongoClient
import requests
import serial


@dataclass
class IngestConfig:
    serial_port: str
    baudrate: int
    race_code: str
    gateway_id: str
    backend_base_url: str
    mongo_url: str
    ingest_mode: str
    read_timeout_s: float
    post_timeout_s: float
    reconnect_delay_s: float


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Read telemetry JSON from serial and POST to backend ingest endpoint."
    )
    parser.add_argument("--port", required=True, help="Serial port, for example COM5")
    parser.add_argument("--baudrate", type=int, default=115200, help="Serial baudrate")
    parser.add_argument("--race-code", required=True, help="Race code already created in backend")
    parser.add_argument("--gateway-id", default="receiver-heltec-1", help="Gateway identifier")
    parser.add_argument(
        "--backend-url",
        default="http://localhost:8080",
        help="Backend base URL, for example http://localhost:8080",
    )
    parser.add_argument(
        "--mongo-url",
        default="mongodb://localhost:27017/telemetry_flipsky",
        help="MongoDB URL used when ingesting directly into the database",
    )
    parser.add_argument(
        "--mode",
        choices=["mongo", "api"],
        default="mongo",
        help="Ingest mode: mongo is the lowest-latency path; api keeps the HTTP backend path",
    )
    parser.add_argument("--read-timeout", type=float, default=1.0, help="Serial read timeout seconds")
    parser.add_argument("--post-timeout", type=float, default=3.0, help="HTTP POST timeout seconds")
    parser.add_argument(
        "--reconnect-delay",
        type=float,
        default=2.0,
        help="Delay in seconds before serial reconnect attempts",
    )
    return parser


def extract_json_payload(line: str) -> Optional[dict]:
    line = line.strip()
    if not line:
        return None

    start = line.find("{")
    if start < 0:
        return None

    try:
        payload, _ = json.JSONDecoder().raw_decode(line[start:])
    except json.JSONDecodeError:
        return None

    if not isinstance(payload, dict):
        return None

    if payload.get("t") != "vesc":
        return None

    return payload


def normalize_payload(payload: dict) -> dict:
    normalized = dict(payload)
    original_seq = normalized.get("q")
    now_ms = int(time.time() * 1000)

    normalized["espSeq"] = original_seq
    normalized["q"] = now_ms

    return normalized


def post_payload(session: requests.Session, cfg: IngestConfig, payload: dict) -> requests.Response:
    endpoint = cfg.backend_base_url.rstrip("/") + "/api/v1/ingest/telemetry"
    body = {
        "raceCode": cfg.race_code,
        "gatewayId": cfg.gateway_id,
        "payload": payload,
    }
    return session.post(endpoint, json=body, timeout=cfg.post_timeout_s)


def normalize_metric_timestamps() -> dict:
    now = time.time()
    iso_now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + ".%03dZ" % int((now % 1) * 1000)
    return {
        "batteryVoltageV": iso_now,
        "deliveredCurrentA": iso_now,
        "powerW": iso_now,
        "electricalRpm": iso_now,
        "speedKmh": iso_now,
        "mosfetTempC": iso_now,
    }


def insert_directly_into_mongo(cfg: IngestConfig, payload: dict) -> bool:
    client = MongoClient(cfg.mongo_url, serverSelectionTimeoutMS=2000)
    db = client.get_default_database()

    race = db.races.find_one({"raceCode": cfg.race_code}, {"telemetryCollection": 1, "status": 1})
    if not race:
        logging.warning("Race not found in MongoDB: %s", cfg.race_code)
        return False

    if race.get("status") != "ACTIVE":
        logging.warning("Race is not active: %s", cfg.race_code)
        return False

    collection_name = race.get("telemetryCollection")
    if not collection_name:
        logging.warning("Race has no telemetryCollection: %s", cfg.race_code)
        return False

    seq = int(payload.get("q"))
    device_ms = int(payload.get("ms"))
    metrics = {
        "batteryVoltageV": float(payload.get("v")),
        "deliveredCurrentA": float(payload.get("ci")),
        "powerW": float(payload.get("p")),
        "electricalRpm": float(payload.get("rpm")),
        "speedKmh": float(payload.get("kmh")),
        "mosfetTempC": float(payload.get("tf")),
    }

    document = {
        "raceId": str(race.get("_id")),
        "raceCode": cfg.race_code,
        "gatewayId": cfg.gateway_id,
        "sourceType": payload.get("t"),
        "seq": seq,
        "deviceMs": device_ms,
        "receivedAt": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + ".%03dZ" % int((time.time() % 1) * 1000),
        "quality": {"ok": int(payload.get("ok", 0)) == 1},
        "metrics": metrics,
        "metricTimestamps": normalize_metric_timestamps(),
        "raw": payload,
    }

    db[collection_name].insert_one(document)
    return True


def run(cfg: IngestConfig) -> int:
    session = requests.Session()
    parsed_count = 0
    posted_count = 0

    while True:
        try:
            logging.info("Opening serial port %s @ %s", cfg.serial_port, cfg.baudrate)
            with serial.Serial(cfg.serial_port, cfg.baudrate, timeout=cfg.read_timeout_s) as ser:
                logging.info("Serial connected. Waiting for telemetry lines...")

                while True:
                    raw = ser.readline()
                    if not raw:
                        continue

                    try:
                        line = raw.decode("utf-8", errors="ignore")
                    except UnicodeDecodeError:
                        continue

                    payload = extract_json_payload(line)
                    if payload is None:
                        continue

                    payload = normalize_payload(payload)

                    parsed_count += 1

                    try:
                        if cfg.ingest_mode == "mongo":
                            ok = insert_directly_into_mongo(cfg, payload)
                            if not ok:
                                continue
                        else:
                            resp = post_payload(session, cfg, payload)
                            if resp.status_code >= 400:
                                logging.warning(
                                    "POST failed status=%s body=%s",
                                    resp.status_code,
                                    resp.text[:500],
                                )
                                continue

                        posted_count += 1
                        seq = payload.get("q")
                        rpm = payload.get("rpm")
                        speed = payload.get("kmh")
                        logging.info(
                            "Ingest OK mode=%s seq=%s rpm=%s kmh=%s parsed=%s posted=%s",
                            cfg.ingest_mode,
                            seq,
                            rpm,
                            speed,
                            parsed_count,
                            posted_count,
                        )
                    except requests.RequestException as ex:
                        logging.warning("POST exception: %s", ex)
                    except Exception as ex:
                        logging.warning("Mongo ingest exception: %s", ex)

        except serial.SerialException as ex:
            logging.error("Serial error: %s", ex)

        logging.info("Reconnecting in %.1f s...", cfg.reconnect_delay_s)
        time.sleep(cfg.reconnect_delay_s)


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )

    parser = build_parser()
    args = parser.parse_args()

    cfg = IngestConfig(
        serial_port=args.port,
        baudrate=args.baudrate,
        race_code=args.race_code,
        gateway_id=args.gateway_id,
        backend_base_url=args.backend_url,
        mongo_url=args.mongo_url,
        ingest_mode=args.mode,
        read_timeout_s=args.read_timeout,
        post_timeout_s=args.post_timeout,
        reconnect_delay_s=args.reconnect_delay,
    )

    return run(cfg)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nStopped by user")
        sys.exit(0)
