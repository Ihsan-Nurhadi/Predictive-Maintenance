from django.core.management.base import BaseCommand
from monitoring.models import Motor, StatusLog, Telemetry, ThresholdConfig


class Command(BaseCommand):
    help = "Delete all motor, telemetry, status log, and threshold records (keeps MqttConfig and users)."

    def handle(self, *args, **options):
        t_del, _ = Telemetry.objects.all().delete()
        s_del, _ = StatusLog.objects.all().delete()
        th_del, _ = ThresholdConfig.objects.all().delete()
        m_del, _ = Motor.objects.all().delete()

        self.stdout.write(
            self.style.SUCCESS(
                f"Cleared {t_del} telemetry, {s_del} status logs, {th_del} thresholds, and {m_del} motors."
            )
        )
