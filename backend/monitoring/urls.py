from django.urls import path
from . import views

urlpatterns = [
    path("health/", views.health_check, name="api-health"),
    path("motors/", views.MotorListView.as_view(), name="motor-list"),
    path(
        "motors/<str:motor_id>/telemetry/",
        views.MotorTelemetryListView.as_view(),
        name="motor-telemetry",
    ),
    path(
        "motors/<str:motor_id>/latest/",
        views.MotorLatestView.as_view(),
        name="motor-latest",
    ),
    path(
        "motors/<str:motor_id>/status-history/",
        views.MotorStatusHistoryView.as_view(),
        name="motor-status-history",
    ),
    path(
        "motors/<str:motor_id>/thresholds/",
        views.MotorThresholdsView.as_view(),
        name="motor-thresholds",
    ),
    path(
        "motors/<str:motor_id>/simulate/",
        views.MotorSimulateView.as_view(),
        name="motor-simulate",
    ),
    path(
        "mqtt-config/",
        views.MqttConfigView.as_view(),
        name="mqtt-config",
    ),
    path(
        "motors/<str:motor_id>/update/",
        views.MotorUpdateView.as_view(),
        name="motor-update",
    ),
    path(
        "motors/<str:motor_id>/mcb/",
        views.MotorMcbToggleView.as_view(),
        name="motor-mcb",
    ),
]
