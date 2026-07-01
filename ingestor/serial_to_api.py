import argparse
import json
import logging
import sys
import time
from dataclasses import dataclass
from typing import Optional

import requests
import serial


@dataclass
class IngestConfig:
    serial_port: str
    baudrate: int
    race_code: str
    gateway_id: str
    backend_base_url: str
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
    end = line.rfind("}")
    if start < 0 or end < 0 or end <= start:
        return None

    candidate = line[start : end + 1]

    try:
        payload = json.loads(candidate)
    except json.JSONDecodeError:
        return None

    if not isinstance(payload, dict):
        return None

    if payload.get("t") != "vesc":
        return None

    return payload


def post_payload(session: requests.Session, cfg: IngestConfig, payload: dict) -> requests.Response:
    endpoint = cfg.backend_base_url.rstrip("/") + "/api/v1/ingest/telemetry"
    body = {
        "raceCode": cfg.race_code,
        "gatewayId": cfg.gateway_id,
        "payload": payload,
    }
    return session.post(endpoint, json=body, timeout=cfg.post_timeout_s)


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

                    parsed_count += 1

                    try:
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
                            "Ingest OK seq=%s rpm=%s kmh=%s parsed=%s posted=%s",
                            seq,
                            rpm,
                            speed,
                            parsed_count,
                            posted_count,
                        )
                    except requests.RequestException as ex:
                        logging.warning("POST exception: %s", ex)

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
