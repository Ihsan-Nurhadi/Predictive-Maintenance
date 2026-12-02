from django.contrib import admin
from .models import Motor, MqttConfig, Telemetry, StatusLog, ThresholdConfig


@admin.register(Motor)
class MotorAdmin(admin.ModelAdmin):
    list_display = ("motor_id", "name", "location", "created_at")
    search_fields = ("motor_id", "name", "location")


@admin.register(ThresholdConfig)
class ThresholdConfigAdmin(admin.ModelAdmin):
    list_display = ("motor", "parameter", "warning_value", "critical_value")
    list_filter = ("motor", "parameter")
    list_editable = ("warning_value", "critical_value")


@admin.register(StatusLog)
class StatusLogAdmin(admin.ModelAdmin):
    list_display = ("motor", "timestamp", "vibration_status", "temperature_status")
    list_filter = ("motor", "vibration_status", "temperature_status")
    date_hierarchy = "timestamp"


@admin.register(Telemetry)
class TelemetryAdmin(admin.ModelAdmin):
    list_display = (
        "motor",
        "timestamp",
        "temperature",
        "speed_x",
        "speed_y",
        "speed_z",
        "displacement_x",
        "displacement_z",
        "noise",
    )
    list_filter = ("motor",)
    date_hierarchy = "timestamp"


@admin.register(MqttConfig)
class MqttConfigAdmin(admin.ModelAdmin):
    list_display = ("host", "port", "username", "topic", "enabled", "updated_at")
