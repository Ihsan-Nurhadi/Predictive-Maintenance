import json
import logging
import math
import random
import signal
import time
from datetime import timedelta

import paho.mqtt.client as mqtt
from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from monitoring.models import Motor, StatusChoices, StatusLog, Telemetry
from monitoring.services.status_evaluator import (
    ensure_default_thresholds,
    evaluate_motor_status,
)

logger = logging.getLogger("auto_inject")


class Command(BaseCommand):
    help = (
        "Continuously inject motor telemetry every 5 seconds and auto-prune "
        "records older than 1 day."
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._running = True

    def add_arguments(self, parser):
        parser.add_argument(
            "--interval",
            type=float,
            default=5.0,
            help="Injection interval in seconds (default: 5.0)",
        )
        parser.add_argument(
            "--retention-days",
            type=float,
            default=1.0,
            help="Max data age in days before auto-delete (default: 1.0)",
        )

    def handle(self, *args, **options):
        signal.signal(signal.SIGINT, self._stop)
        signal.signal(signal.SIGTERM, self._stop)

        interval = options["interval"]
        retention_days = options["retention_days"]

        motors = [
            self._ensure_motor("motor-01", "Motor Induksi Utama", "Production Line A"),
            self._ensure_motor("motor-02", "Motor Pompa Pendingin", "Cooling Station B"),
        ]

        mqtt_client = self._connect_mqtt()
        rng = random.Random()
        step = 0

        logger.info(
            "Starting auto_inject (interval=%.1fs, retention=%.1f day(s))...",
            interval,
            retention_days,
        )

        try:
            while self._running:
                now = timezone.now()

                for idx, motor in enumerate(motors):
                    pt = self._generate_point(step + idx * 17, rng)

                    # Preserve current MCB toggle state from latest record
                    latest = Telemetry.objects.filter(motor=motor).first()
                    mcb_on = latest.mcb_status if latest else True

                    Telemetry.objects.create(
                        motor=motor,
                        timestamp=now,
                        temperature=pt["temperature"],
                        speed_x=pt["speed_x"],
                        speed_y=pt["speed_y"],
                        speed_z=pt["speed_z"],
                        displacement_x=pt["displacement_x"],
                        displacement_z=pt["displacement_z"],
                        noise=pt["noise"],
                        voltage=pt["voltage"],
                        current=pt["current"],
                        frequency=pt["frequency"],
                        mcb_status=mcb_on,
                    )

                    last_status = StatusLog.objects.filter(motor=motor).first()
                    prev_vib = last_status.vibration_status if last_status else StatusChoices.NORMAL
                    prev_temp = last_status.temperature_status if last_status else StatusChoices.NORMAL

                    vib_status, temp_status = evaluate_motor_status(
                        motor=motor,
                        temperature=pt["temperature"],
                        speed_x=pt["speed_x"],
                        speed_y=pt["speed_y"],
                        speed_z=pt["speed_z"],
                        prev_vib_status=prev_vib,
                        prev_temp_status=prev_temp,
                    )

                    if last_status is None or vib_status != prev_vib or temp_status != prev_temp:
                        StatusLog.objects.create(
                            motor=motor,
                            timestamp=now,
                            vibration_status=vib_status,
                            temperature_status=temp_status,
                        )

                    self._publish_mqtt(
                        mqtt_client,
                        motor.motor_id,
                        now,
                        pt,
                        mcb_on,
                        vib_status,
                        temp_status,
                    )

                # Auto-prune records older than retention_days every ~10 minutes (120 steps)
                if step % 120 == 0:
                    self._prune_old_data(retention_days)

                step += 1
                time.sleep(interval)
        finally:
            if mqtt_client is not None:
                mqtt_client.loop_stop()
                mqtt_client.disconnect()
            logger.info("auto_inject stopped.")

    def _stop(self, signum, frame):
        self._running = False

    def _ensure_motor(self, motor_id: str, name: str, location: str) -> Motor:
        motor, _ = Motor.objects.get_or_create(
            motor_id=motor_id,
            defaults={"name": name, "location": location},
        )
        ensure_default_thresholds(motor)
        return motor

    def _generate_point(self, step: int, rng: random.Random) -> dict:
        temp = 58.0 + math.sin(step * 0.04) * 2.5 + rng.gauss(0, 0.4)
        speed_x = 1.9 + rng.gauss(0, 0.14)
        speed_y = 1.7 + rng.gauss(0, 0.12)
        speed_z = 2.1 + rng.gauss(0, 0.15)
        disp_x = 0.32 + rng.gauss(0, 0.03)
        disp_z = 0.38 + rng.gauss(0, 0.03)
        noise = 0.65 + rng.gauss(0, 0.05)
        voltage = 380.0 + math.sin(step * 0.03) * 2.0 + rng.gauss(0, 1.2)
        current = 12.4 + math.sin(step * 0.05) * 0.4 + rng.gauss(0, 0.25)
        frequency = 50.0 + rng.gauss(0, 0.07)

        return {
            "temperature": round(max(20.0, temp), 2),
            "speed_x": round(max(0.1, speed_x), 3),
            "speed_y": round(max(0.1, speed_y), 3),
            "speed_z": round(max(0.1, speed_z), 3),
            "displacement_x": round(max(0.05, disp_x), 3),
            "displacement_z": round(max(0.05, disp_z), 3),
            "noise": round(max(0.05, noise), 3),
            "voltage": round(max(0.0, voltage), 1),
            "current": round(max(0.0, current), 2),
            "frequency": round(max(0.0, frequency), 2),
        }

    def _prune_old_data(self, retention_days: float):
        cutoff = timezone.now() - timedelta(days=retention_days)
        tel_del, _ = Telemetry.objects.filter(timestamp__lt=cutoff).delete()
        stat_del, _ = StatusLog.objects.filter(timestamp__lt=cutoff).delete()
        if tel_del or stat_del:
            logger.info(
                "Auto-pruned %d telemetry rows and %d status logs older than %.1f day(s).",
                tel_del,
                stat_del,
                retention_days,
            )

    def _connect_mqtt(self):
        try:
            client = mqtt.Client(
                callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
                client_id="django-auto-injector",
            )
            if settings.MQTT_USERNAME:
                client.username_pw_set(settings.MQTT_USERNAME, settings.MQTT_PASSWORD)
            client.reconnect_delay_set(min_delay=2, max_delay=30)
            client.connect_async(settings.MQTT_HOST, settings.MQTT_PORT, keepalive=60)
            client.loop_start()
            return client
        except Exception as exc:
            logger.warning("MQTT publish disabled for auto_inject (%s).", exc)
            return None

    def _publish_mqtt(self, client, motor_id, ts, pt, mcb_on, vib_status, temp_status):
        if client is None or not client.is_connected():
            return
        try:
            ts_str = ts.strftime("%Y-%m-%dT%H:%M:%SZ")
            tel_payload = {"motor_id": motor_id, "timestamp": ts_str, "mcb_status": mcb_on, **pt}
            stat_payload = {
                "motor_id": motor_id,
                "timestamp": ts_str,
                "vibration_status": vib_status,
                "temperature_status": temp_status,
            }
            client.publish(f"factory/motor/{motor_id}/telemetry", json.dumps(tel_payload), qos=1)
            client.publish(f"factory/motor/{motor_id}/status", json.dumps(stat_payload), qos=1)
        except Exception as exc:
            logger.warning("Failed publishing auto_inject MQTT message: %s", exc)
