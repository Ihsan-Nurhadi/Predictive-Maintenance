from django.conf import settings
from django.db import connection
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import generics, status
from rest_framework.decorators import api_view
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Motor, MqttConfig, Telemetry, StatusLog, ThresholdConfig
from .serializers import (
    MotorSerializer,
    MqttConfigSerializer,
    TelemetrySerializer,
    StatusLogSerializer,
    ThresholdConfigSerializer,
)
from .services.demo_seeder import VALID_SCENARIOS, seed_motor


class TelemetryPagination(PageNumberPagination):
    page_size = 200
    page_size_query_param = "limit"
    max_page_size = 5000


class MotorListView(generics.ListAPIView):
    queryset = Motor.objects.all()
    serializer_class = MotorSerializer


class MotorTelemetryListView(generics.ListAPIView):
    serializer_class = TelemetrySerializer
    pagination_class = TelemetryPagination

    def get_queryset(self):
        motor = get_object_or_404(Motor, motor_id=self.kwargs["motor_id"])
        qs = Telemetry.objects.filter(motor=motor).order_by("-timestamp")

        from_param = self.request.query_params.get("from")
        to_param = self.request.query_params.get("to")

        if from_param:
            dt_from = parse_datetime(from_param)
            if dt_from:
                qs = qs.filter(timestamp__gte=dt_from)

        if to_param:
            dt_to = parse_datetime(to_param)
            if dt_to:
                qs = qs.filter(timestamp__lte=dt_to)

        return qs


class MotorLatestView(APIView):
    def get(self, request, motor_id):
        motor = get_object_or_404(Motor, motor_id=motor_id)
        latest_telemetry = Telemetry.objects.filter(motor=motor).first()
        latest_status = StatusLog.objects.filter(motor=motor).first()
        thresholds = ThresholdConfig.objects.filter(motor=motor)

        return Response(
            {
                "motor": MotorSerializer(motor).data,
                "telemetry": (
                    TelemetrySerializer(latest_telemetry).data if latest_telemetry else None
                ),
                "status": (
                    StatusLogSerializer(latest_status).data if latest_status else None
                ),
                "thresholds": ThresholdConfigSerializer(thresholds, many=True).data,
            }
        )


class MotorStatusHistoryView(generics.ListAPIView):
    serializer_class = StatusLogSerializer
    pagination_class = TelemetryPagination

    def get_queryset(self):
        motor = get_object_or_404(Motor, motor_id=self.kwargs["motor_id"])
        return StatusLog.objects.filter(motor=motor).order_by("-timestamp")


class MotorThresholdsView(generics.ListAPIView):
    serializer_class = ThresholdConfigSerializer
    pagination_class = None

    def get_queryset(self):
        motor = get_object_or_404(Motor, motor_id=self.kwargs["motor_id"])
        return ThresholdConfig.objects.filter(motor=motor)


class MotorSimulateView(APIView):
    """Regenerate demo telemetry in SQLite for a given scenario from the UI."""

    authentication_classes = []

    def post(self, request, motor_id):
        scenario = (request.data.get("scenario") or "mixed").strip()
        if scenario not in VALID_SCENARIOS:
            return Response(
                {"error": f"Invalid scenario. Must be one of: {', '.join(VALID_SCENARIOS)}"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        motor = Motor.objects.filter(motor_id=motor_id).first()
        name = motor.name if motor else f"Motor {motor_id}"
        location = motor.location if motor else "Production Line A"

        tel_count, status_count = seed_motor(
            motor_id=motor_id,
            name=name,
            location=location,
            hours=24,
            reset=True,
            seed=42 if motor_id == "motor-01" else 99,
            scenario=scenario,
        )

        motor = Motor.objects.get(motor_id=motor_id)
        latest_telemetry = Telemetry.objects.filter(motor=motor).first()
        latest_status = StatusLog.objects.filter(motor=motor).first()

        return Response(
            {
                "scenario": scenario,
                "telemetry_count": tel_count,
                "status_count": status_count,
                "telemetry": TelemetrySerializer(latest_telemetry).data if latest_telemetry else None,
                "status": StatusLogSerializer(latest_status).data if latest_status else None,
            },
            status=status.HTTP_200_OK,
        )


class MotorMcbToggleView(APIView):
    """Toggle MCB ON/OFF state without altering existing sensor parameter values."""

    authentication_classes = []

    def post(self, request, motor_id):
        motor = get_object_or_404(Motor, motor_id=motor_id)
        latest = Telemetry.objects.filter(motor=motor).first()

        mcb_on = request.data.get("mcb_status")
        if not isinstance(mcb_on, bool):
            mcb_on = not (latest.mcb_status if latest else True)

        if latest:
            latest.mcb_status = mcb_on
            latest.save(update_fields=["mcb_status"])
            snap = latest
        else:
            snap = Telemetry.objects.create(
                motor=motor,
                timestamp=timezone.now(),
                temperature=58.0,
                speed_x=1.9,
                speed_y=1.7,
                speed_z=2.1,
                displacement_x=0.32,
                displacement_z=0.38,
                noise=0.65,
                voltage=380.0,
                current=12.4,
                frequency=50.0,
                mcb_status=mcb_on,
            )

        return Response(
            {
                "motor_id": motor_id,
                "mcb_status": snap.mcb_status,
                "telemetry": TelemetrySerializer(snap).data,
            },
            status=status.HTTP_200_OK,
        )


class MqttConfigView(APIView):
    """Read or update MQTT broker credentials & topic stored in SQLite."""

    authentication_classes = []

    def _get_or_create(self) -> MqttConfig:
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

    def get(self, request):
        cfg = self._get_or_create()
        return Response(MqttConfigSerializer(cfg).data)

    def post(self, request):
        cfg = self._get_or_create()
        host = (request.data.get("host") or "").strip()
        topic = (request.data.get("topic") or "").strip()
        if not host or not topic:
            return Response(
                {"error": "Host dan Topic wajib diisi."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            port = int(request.data.get("port", 1883))
            if port < 1 or port > 65535:
                raise ValueError()
        except (TypeError, ValueError):
            return Response(
                {"error": "Port harus berupa angka 1-65535."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        cfg.host = host
        cfg.port = port
        cfg.username = (request.data.get("username") or "").strip()
        if "password" in request.data and request.data["password"] is not None:
            cfg.password = str(request.data["password"])
        cfg.topic = topic
        cfg.enabled = bool(request.data.get("enabled", True))
        cfg.save()

        return Response(MqttConfigSerializer(cfg).data, status=status.HTTP_200_OK)


class MotorUpdateView(APIView):
    """Update device name or location for a motor."""

    authentication_classes = []

    def post(self, request, motor_id):
        motor, _ = Motor.objects.get_or_create(
            motor_id=motor_id,
            defaults={"name": f"Motor {motor_id}", "location": "Production Line"},
        )
        name = (request.data.get("name") or "").strip()
        location = request.data.get("location")
        if name:
            motor.name = name
        if location is not None:
            motor.location = str(location).strip()
        motor.save()
        return Response(MotorSerializer(motor).data, status=status.HTTP_200_OK)


@api_view(["GET"])
def health_check(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1;")
        return Response({"status": "ok", "database": "ok"}, status=status.HTTP_200_OK)
    except Exception as exc:
        return Response(
            {"status": "error", "detail": str(exc)},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
