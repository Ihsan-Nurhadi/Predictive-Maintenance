from rest_framework import serializers
from .models import Motor, MqttConfig, Telemetry, StatusLog, ThresholdConfig


class MotorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Motor
        fields = ["id", "motor_id", "name", "location", "created_at"]


class TelemetrySerializer(serializers.ModelSerializer):
    motor_id = serializers.CharField(source="motor.motor_id", read_only=True)

    class Meta:
        model = Telemetry
        fields = [
            "id",
            "motor_id",
            "timestamp",
            "temperature",
            "speed_x",
            "speed_y",
            "speed_z",
            "displacement_x",
            "displacement_z",
            "noise",
            "voltage",
            "current",
            "frequency",
            "mcb_status",
            "zone",
            "condition",
        ]


class StatusLogSerializer(serializers.ModelSerializer):
    motor_id = serializers.CharField(source="motor.motor_id", read_only=True)

    class Meta:
        model = StatusLog
        fields = ["id", "motor_id", "timestamp", "vibration_status", "temperature_status"]


class ThresholdConfigSerializer(serializers.ModelSerializer):
    motor_id = serializers.CharField(source="motor.motor_id", read_only=True)

    class Meta:
        model = ThresholdConfig
        fields = ["id", "motor_id", "parameter", "warning_value", "critical_value"]


class MqttConfigSerializer(serializers.ModelSerializer):
    class Meta:
        model = MqttConfig
        fields = ["id", "host", "port", "username", "password", "topic", "enabled", "updated_at"]
