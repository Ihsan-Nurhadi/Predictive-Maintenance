from django.db import models


class StatusChoices(models.TextChoices):
    NORMAL = "normal", "Normal"
    WARNING = "warning", "Warning"
    CRITICAL = "critical", "Critical"


class ThresholdParameter(models.TextChoices):
    TEMPERATURE = "temperature", "Temperature"
    VIBRATION = "vibration", "Vibration (RMS)"


# Default thresholds for newly registered motors.
# IMPORTANT: Adjust these values in Django Admin to match your actual motor
# specifications (e.g. refer to ISO 10816 / ISO 20816 for vibration limits).
DEFAULT_THRESHOLDS = {
    ThresholdParameter.TEMPERATURE: {
        "warning_value": 70.0,   # °C - adjust to motor insulation class
        "critical_value": 85.0,  # °C - adjust to motor thermal limit
    },
    ThresholdParameter.VIBRATION: {
        "warning_value": 4.5,    # m/s (or configured unit) - adjust per ISO 10816 / ISO 20816
        "critical_value": 7.1,   # m/s (or configured unit) - adjust per ISO 10816 / ISO 20816
    },
}


class Motor(models.Model):
    motor_id = models.CharField(max_length=64, unique=True, db_index=True)
    name = models.CharField(max_length=128)
    location = models.CharField(max_length=128, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["motor_id"]

    def __str__(self):
        return f"{self.motor_id} ({self.name})"


class Telemetry(models.Model):
    motor = models.ForeignKey(Motor, on_delete=models.CASCADE, related_name="telemetries")
    timestamp = models.DateTimeField(db_index=True)
    temperature = models.FloatField()
    speed_x = models.FloatField()
    speed_y = models.FloatField()
    speed_z = models.FloatField()
    displacement_x = models.FloatField()
    displacement_z = models.FloatField()
    noise = models.FloatField()
    voltage = models.FloatField(default=380.0)
    current = models.FloatField(default=12.4)
    frequency = models.FloatField(default=50.0)
    mcb_status = models.BooleanField(default=True)
    zone = models.CharField(max_length=64, blank=True, default="")
    condition = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        ordering = ["-timestamp"]
        indexes = [
            models.Index(fields=["motor", "-timestamp"]),
        ]

    def __str__(self):
        return f"{self.motor.motor_id} @ {self.timestamp.isoformat()}"


class StatusLog(models.Model):
    motor = models.ForeignKey(Motor, on_delete=models.CASCADE, related_name="status_logs")
    timestamp = models.DateTimeField(db_index=True)
    vibration_status = models.CharField(
        max_length=16, choices=StatusChoices.choices, default=StatusChoices.NORMAL
    )
    temperature_status = models.CharField(
        max_length=16, choices=StatusChoices.choices, default=StatusChoices.NORMAL
    )

    class Meta:
        ordering = ["-timestamp"]
        indexes = [
            models.Index(fields=["motor", "-timestamp"]),
        ]

    def __str__(self):
        return (
            f"{self.motor.motor_id} @ {self.timestamp.isoformat()} "
            f"[vib={self.vibration_status}, temp={self.temperature_status}]"
        )


class ThresholdConfig(models.Model):
    motor = models.ForeignKey(Motor, on_delete=models.CASCADE, related_name="thresholds")
    parameter = models.CharField(max_length=32, choices=ThresholdParameter.choices)
    warning_value = models.FloatField()
    critical_value = models.FloatField()

    class Meta:
        unique_together = ("motor", "parameter")
        ordering = ["motor", "parameter"]

    def __str__(self):
        return (
            f"{self.motor.motor_id} - {self.parameter}: "
            f"warn={self.warning_value}, crit={self.critical_value}"
        )


class MqttConfig(models.Model):
    host = models.CharField(max_length=255, default="127.0.0.1")
    port = models.IntegerField(default=1883)
    username = models.CharField(max_length=128, blank=True, default="")
    password = models.CharField(max_length=255, blank=True, default="")
    topic = models.CharField(max_length=255, default="factory/motor/+/telemetry")
    enabled = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"MQTT {self.host}:{self.port} ({self.topic})"
