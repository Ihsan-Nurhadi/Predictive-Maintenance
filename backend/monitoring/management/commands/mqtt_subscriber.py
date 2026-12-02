import json
import logging
import signal
import sys
import time

import paho.mqtt.client as mqtt
from django.conf import settings
from django.core.management.base import BaseCommand

from monitoring.models import Motor, MqttConfig, StatusChoices, StatusLog, Telemetry
from monitoring.services.status_evaluator import (
    ensure_default_thresholds,
    evaluate_motor_status,
)
from monitoring.services.validator import (
    PayloadValidationError,
    validate_telemetry_payload,
)

logger = logging.getLogger("mqtt_subscriber")


class Command(BaseCommand):
    help = "Subscribe to MQTT motor telemetry, persist to SQLite, and publish status."

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._running = True
        self._last_status_cache = {}
        self._active_topic = "factory/motor/+/telemetry"
        self._active_updated_at = None

    def _get_or_init_config(self) -> MqttConfig:
        cfg = MqttConfig.objects.first()
        if cfg is None:
            cfg = MqttConfig.objects.create(
                host=settings.MQTT_HOST,
                port=settings.MQTT_PORT,
                username=settings.MQTT_USERNAME,
                password=settings.MQTT_PASSWORD,
                topic="factory/motor/+/telemetry",
                enabled=True,
            )
        return cfg

    def handle(self, *args, **options):
        signal.signal(signal.SIGINT, self._handle_shutdown)
        signal.signal(signal.SIGTERM, self._handle_shutdown)

        backoff = 1
        while self._running:
            cfg = self._get_or_init_config()
            if not cfg.enabled:
                time.sleep(3)
                continue

            self._active_topic = cfg.topic or "factory/motor/+/telemetry"
            self._active_updated_at = cfg.updated_at

            client = mqtt.Client(
                callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
                client_id="django-pm-subscriber",
                clean_session=True,
            )

            if cfg.username:
                client.username_pw_set(cfg.username, cfg.password)

            client.on_connect = self._on_connect
            client.on_disconnect = self._on_disconnect
            client.on_message = self._on_message
            client.reconnect_delay_set(min_delay=1, max_delay=60)

            try:
                logger.info(
                    "Connecting to MQTT broker %s:%s (topic=%s)...",
                    cfg.host,
                    cfg.port,
                    self._active_topic,
                )
                client.connect(cfg.host, cfg.port, keepalive=60)
                backoff = 1
                last_cfg_check = time.monotonic()

                while self._running:
                    rc = client.loop(timeout=1.0)
                    if rc != 0:
                        break
                    if time.monotonic() - last_cfg_check >= 3.0:
                        last_cfg_check = time.monotonic()
                        latest_cfg = MqttConfig.objects.first()
                        if latest_cfg and (
                            latest_cfg.updated_at != self._active_updated_at
                            or not latest_cfg.enabled
                        ):
                            logger.info("MQTT config changed in DB, reconnecting...")
                            break

                client.disconnect()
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
            logger.info("Connected to MQTT broker. Subscribing to %s (QoS 1).", self._active_topic)
            client.subscribe(self._active_topic, qos=1)
        else:
            logger.error("MQTT connection refused with reason code: %s", reason_code)

    def _on_disconnect(self, client, userdata, disconnect_flags, reason_code, properties=None):
        if self._running:
            logger.warning("Disconnected from MQTT broker (reason=%s).", reason_code)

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
            default_loc = f"Zone {cleaned['zone']}" if cleaned["zone"] else "Production Line"
            motor, created = Motor.objects.get_or_create(
                motor_id=motor_id,
                defaults={
                    "name": f"Motor {motor_id}",
                    "location": default_loc,
                },
            )
            if created:
                ensure_default_thresholds(motor)
                logger.info("Registered new motor: %s", motor_id)
            elif cleaned["zone"] and motor.location in ("", "Production Line"):
                motor.location = f"Zone {cleaned['zone']}"
                motor.save(update_fields=["location"])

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
                zone=cleaned["zone"],
                condition=cleaned["condition"],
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
