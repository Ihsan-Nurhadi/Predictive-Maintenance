from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from monitoring.models import StatusLog, Telemetry


class Command(BaseCommand):
    help = "Delete telemetry and status logs older than N days to keep SQLite compact."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=30,
            help="Retention period in days (default: 30).",
        )

    def handle(self, *args, **options):
        days = options["days"]
        cutoff = timezone.now() - timedelta(days=days)
        tel_deleted, _ = Telemetry.objects.filter(timestamp__lt=cutoff).delete()
        status_deleted, _ = StatusLog.objects.filter(timestamp__lt=cutoff).delete()

        self.stdout.write(
            self.style.SUCCESS(
                f"Pruned {tel_deleted} telemetry rows and {status_deleted} status logs older than {days} days."
            )
        )
