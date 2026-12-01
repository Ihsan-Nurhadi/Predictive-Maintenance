import json
import logging
import signal
import sys
import time

import paho.mqtt.client as mqtt
from django.conf import settings
from django.core.management.base import BaseCommand

from monitoring.models import Motor, StatusChoices, StatusLog, Telemetry
from monitoring.services.status_evaluator import (
    ensure_default_thresholds,
    evaluate_motor_status,
)
from monitoring.services.validator import (
    PayloadValidationError,
    validate_telemetry_payload,
)

logger = logging.getLogger("mqtt_subscriber")

TELEMETRY_TOPIC = "factory/motor/+/telemetry"


class Command(BaseCommand):
    help = "Subscribe to MQTT motor telemetry, persist to SQLite, and publish status."

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._running = True
        self._last_status_cache = {}

    def handle(self, *args, **options):
        signal.signal(signal.SIGINT, self._handle_shutdown)
        signal.signal(signal.SIGTERM, self._handle_shutdown)

        client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id="django-pm-subscriber",
            clean_session=True,
        )

        if settings.MQTT_USERNAME:
            client.username_pw_set(settings.MQTT_USERNAME, settings.MQTT_PASSWORD)

        client.on_connect = self._on_connect
        client.on_disconnect = self._on_disconnect
        client.on_message = self._on_message
        client.reconnect_delay_set(min_delay=1, max_delay=60)

        backoff = 1
        while self._running:
            try:
                logger.info(
                    "Connecting to MQTT broker %s:%s...",
                    settings.MQTT_HOST,
                    settings.MQTT_PORT,
                )
                client.connect(settings.MQTT_HOST, settings.MQTT_PORT, keepalive=60)
                backoff = 1
                client.loop_forever(retry_first_connection=False)
            except Exception as exc:
                if not self._running:
                    break
                logger.warning(
                    "MQTT connection failed (%s). Retrying in %s seconds...",
                    exc,
                    backoff,
                )
                time.sleep(backoff)
                backoff = min(backoff * 2, 60)

        logger.info("MQTT subscriber stopped.")

    def _handle_shutdown(self, signum, frame):
        logger.info("Received signal %s, shutting down MQTT subscriber...", signum)
        self._running = False
        sys.exit(0)

    def _on_connect(self, client, userdata, flags, reason_code, properties=None):
        if reason_code == 0:
            logger.info("Connected to MQTT broker. Subscribing to %s (QoS 1).", TELEMETRY_TOPIC)
            client.subscribe(TELEMETRY_TOPIC, qos=1)
        else:
            logger.error("MQTT connection refused with reason code: %s", reason_code)

    def _on_disconnect(self, client, userdata, disconnect_flags, reason_code, properties=None):
        if self._running:
            logger.warning("Disconnected from MQTT broker (reason=%s). Auto-reconnecting...", reason_code)

    def _on_message(self, client, userdata, msg):
        try:
            raw_text = msg.payload.decode("utf-8")
            raw_data = json.loads(raw_text)
            cleaned = validate_telemetry_payload(raw_data)
        except (UnicodeDecodeError, json.JSONDecodeError, PayloadValidationError) as exc:
            logger.warning("Invalid payload on topic %s discarded: %s", msg.topic, exc)
            return
        except Exception as exc:
            logger.exception("Unexpected error parsing payload on %s: %s", msg.topic, exc)
            return

        try:
            motor_id = cleaned["motor_id"]
            motor, created = Motor.objects.get_or_create(
                motor_id=motor_id,
                defaults={
                    "name": f"Motor {motor_id}",
                    "location": "Production Line",
                },
            )
            if created:
                ensure_default_thresholds(motor)
                logger.info("Registered new motor: %s", motor_id)

            Telemetry.objects.create(
                motor=motor,
                timestamp=cleaned["timestamp"],
                temperature=cleaned["temperature"],
                speed_x=cleaned["speed_x"],
                speed_y=cleaned["speed_y"],
                speed_z=cleaned["speed_z"],
                displacement_x=cleaned["displacement_x"],
                displacement_z=cleaned["displacement_z"],
                noise=cleaned["noise"],
                voltage=cleaned["voltage"],
                current=cleaned["current"],
                frequency=cleaned["frequency"],
                mcb_status=cleaned["mcb_status"],
            )

            prev_vib, prev_temp = self._get_previous_status(motor)
            vib_status, temp_status = evaluate_motor_status(
                motor=motor,
                temperature=cleaned["temperature"],
                speed_x=cleaned["speed_x"],
                speed_y=cleaned["speed_y"],
                speed_z=cleaned["speed_z"],
                prev_vib_status=prev_vib,
                prev_temp_status=prev_temp,
            )

            if (
                motor_id not in self._last_status_cache
                or vib_status != prev_vib
                or temp_status != prev_temp
            ):
                StatusLog.objects.create(
                    motor=motor,
                    timestamp=cleaned["timestamp"],
                    vibration_status=vib_status,
                    temperature_status=temp_status,
                )
                self._last_status_cache[motor_id] = (vib_status, temp_status)

            status_topic = f"factory/motor/{motor_id}/status"
            status_payload = {
                "motor_id": motor_id,
                "timestamp": cleaned["timestamp"].isoformat(),
                "vibration_status": vib_status,
                "temperature_status": temp_status,
            }
            client.publish(status_topic, json.dumps(status_payload), qos=1)
        except Exception as exc:
            logger.exception("Failed processing telemetry for %s: %s", msg.topic, exc)

    def _get_previous_status(self, motor: Motor) -> tuple[str, str]:
        if motor.motor_id in self._last_status_cache:
            return self._last_status_cache[motor.motor_id]
        last_log = StatusLog.objects.filter(motor=motor).first()
        if last_log:
            pair = (last_log.vibration_status, last_log.temperature_status)
            self._last_status_cache[motor.motor_id] = pair
            return pair
        return (StatusChoices.NORMAL, StatusChoices.NORMAL)
