#!/usr/bin/env python3
"""
MQTT Telemetry Simulator for Electric Motor Predictive Maintenance.

Usage:
    python simulate.py --motor-id motor-01 --scenario normal --interval 1.0
"""
import argparse
import json
import math
import os
import random
import signal
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import paho.mqtt.client as mqtt
from dotenv import load_dotenv

# Load .env from project root if present
ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

RUNNING = True


def handle_signal(signum, frame):
    global RUNNING
    RUNNING = False


def generate_payload(motor_id: str, scenario: str, step: int) -> dict:
    """Generate realistic motor sensor readings based on the active scenario."""
    # Base normal operating values
    temp = 58.0 + math.sin(step * 0.05) * 1.5 + random.gauss(0, 0.4)
    speed_x = 1.9 + random.gauss(0, 0.12)
    speed_y = 1.7 + random.gauss(0, 0.10)
    speed_z = 2.1 + random.gauss(0, 0.14)
    disp_x = 0.32 + random.gauss(0, 0.03)
    disp_z = 0.38 + random.gauss(0, 0.03)
    noise = 0.65 + random.gauss(0, 0.05)
    voltage = 380.0 + random.gauss(0, 2.2)
    current = 12.4 + random.gauss(0, 0.35)
    frequency = 50.0 + random.gauss(0, 0.08)

    if scenario == "overheating":
        # Gradual temperature climb from ~58°C up to ~92°C
        ramp = min(step * 0.65, 34.0)
        temp = 58.0 + ramp + random.gauss(0, 0.5)
        current += (ramp / 34.0) * 4.5

    elif scenario == "bearing_fault":
        # Progressive vibration, displacement, and acoustic noise elevation
        severity = min(1.0 + step * 0.08, 4.2)
        speed_x = 2.0 * severity + random.gauss(0, 0.35)
        speed_y = 1.8 * severity + random.gauss(0, 0.30)
        speed_z = 2.3 * severity + random.gauss(0, 0.40)
        disp_x = 0.35 * severity + random.gauss(0, 0.06)
        disp_z = 0.42 * severity + random.gauss(0, 0.06)
        noise = 0.70 * severity + random.gauss(0, 0.10)
        current += (severity - 1.0) * 2.2

    elif scenario == "random_spike":
        # Occasional sudden spikes in vibration and temperature (~15% chance)
        if random.random() < 0.15:
            temp += random.uniform(15.0, 30.0)
            speed_x += random.uniform(3.5, 6.5)
            speed_y += random.uniform(3.0, 5.5)
            speed_z += random.uniform(4.0, 7.0)
            disp_x += random.uniform(0.8, 1.6)
            disp_z += random.uniform(0.9, 1.8)
            noise += random.uniform(1.2, 2.5)
            current += random.uniform(3.0, 7.0)

    return {
        "motor_id": motor_id,
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "temperature": round(max(0.0, temp), 2),
        "speed_x": round(max(0.0, speed_x), 3),
        "speed_y": round(max(0.0, speed_y), 3),
        "speed_z": round(max(0.0, speed_z), 3),
        "displacement_x": round(max(0.0, disp_x), 3),
        "displacement_z": round(max(0.0, disp_z), 3),
        "noise": round(max(0.0, noise), 3),
        "voltage": round(max(0.0, voltage), 1),
        "current": round(max(0.0, current), 2),
        "frequency": round(max(0.0, frequency), 2),
        "mcb_status": True,
    }


def main():
    parser = argparse.ArgumentParser(description="Motor Telemetry MQTT Simulator")
    parser.add_argument("--motor-id", default="motor-01", help="Target motor ID (default: motor-01)")
    parser.add_argument(
        "--scenario",
        choices=["normal", "overheating", "bearing_fault", "random_spike"],
        default="normal",
        help="Simulation scenario (default: normal)",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=1.0,
        help="Publish interval in seconds (default: 1.0)",
    )
    parser.add_argument("--host", default=os.getenv("MQTT_HOST", "127.0.0.1"), help="MQTT broker host")
    parser.add_argument("--port", type=int, default=int(os.getenv("MQTT_PORT", "1883")), help="MQTT broker port")
    args = parser.parse_args()

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=f"sim-{args.motor_id}-{random.randint(1000, 9999)}",
    )
    username = os.getenv("MQTT_USERNAME", "")
    password = os.getenv("MQTT_PASSWORD", "")
    if username:
        client.username_pw_set(username, password)

    client.reconnect_delay_set(min_delay=1, max_delay=30)

    print(f"[Simulator] Connecting to {args.host}:{args.port} (motor={args.motor_id}, scenario={args.scenario})...")
    client.connect(args.host, args.port, keepalive=60)
    client.loop_start()

    topic = f"factory/motor/{args.motor_id}/telemetry"
    step = 0

    try:
        while RUNNING:
            payload = generate_payload(args.motor_id, args.scenario, step)
            info = client.publish(topic, json.dumps(payload), qos=1)
            info.wait_for_publish(timeout=2.0)
            print(
                f"[{payload['timestamp']}] {topic} -> "
                f"T={payload['temperature']}°C, "
                f"Speed=({payload['speed_x']}, {payload['speed_y']}, {payload['speed_z']})"
            )
            step += 1
            time.sleep(args.interval)
    finally:
        client.loop_stop()
        client.disconnect()
        print("[Simulator] Stopped.")


if __name__ == "__main__":
    main()
