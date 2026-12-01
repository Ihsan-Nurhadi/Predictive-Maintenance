import math
import random
from datetime import timedelta

from django.utils import timezone

from monitoring.models import Motor, StatusChoices, StatusLog, Telemetry
from monitoring.services.status_evaluator import (
    ensure_default_thresholds,
    evaluate_motor_status,
)

VALID_SCENARIOS = ("mixed", "normal", "overheating", "bearing_fault", "random_spike")


def synthesize_point(ts, progress: float, rng: random.Random, scenario: str = "mixed") -> dict:
    """
    Synthesize realistic motor sensor values.
    progress in [0.0, 1.0] across the seeded time window.
    """
    temp = 58.0 + math.sin(progress * math.pi * 8) * 2.5 + rng.gauss(0, 0.4)
    speed_x = 1.9 + rng.gauss(0, 0.12)
    speed_y = 1.7 + rng.gauss(0, 0.10)
    speed_z = 2.1 + rng.gauss(0, 0.14)
    disp_x = 0.32 + rng.gauss(0, 0.03)
    disp_z = 0.38 + rng.gauss(0, 0.03)
    noise = 0.65 + rng.gauss(0, 0.04)
    voltage = 380.0 + math.sin(progress * math.pi * 6) * 2.5 + rng.gauss(0, 1.4)
    current = 12.4 + math.sin(progress * math.pi * 4) * 0.4 + rng.gauss(0, 0.25)
    frequency = 50.0 + rng.gauss(0, 0.08)

    if scenario == "mixed":
        if 0.30 <= progress <= 0.42:
            bell = math.sin(((progress - 0.30) / 0.12) * math.pi)
            temp += 30.0 * bell
            current += 4.2 * bell
        if 0.65 <= progress <= 0.75:
            bell = math.sin(((progress - 0.65) / 0.10) * math.pi)
            mult = 1.0 + 3.0 * bell
            speed_x *= mult
            speed_y *= mult
            speed_z *= mult
            disp_x *= mult
            disp_z *= mult
            noise *= mult
            current += 5.5 * bell
    elif scenario == "overheating":
        if progress > 0.75:
            ramp = (progress - 0.75) / 0.25
            temp += 32.0 * ramp
            current += 4.5 * ramp
    elif scenario == "bearing_fault":
        if progress > 0.75:
            ramp = (progress - 0.75) / 0.25
            mult = 1.0 + 3.4 * ramp
            speed_x *= mult
            speed_y *= mult
            speed_z *= mult
            disp_x *= mult
            disp_z *= mult
            noise *= mult
            current += 6.0 * ramp
    elif scenario == "random_spike":
        if rng.random() < 0.18 or progress > 0.985:
            temp += rng.uniform(16.0, 30.0)
            speed_x += rng.uniform(3.5, 6.0)
            speed_y += rng.uniform(3.0, 5.5)
            speed_z += rng.uniform(4.0, 6.5)
            disp_x += rng.uniform(0.8, 1.5)
            disp_z += rng.uniform(0.9, 1.6)
            noise += rng.uniform(1.2, 2.2)
            current += rng.uniform(3.0, 7.0)

    return {
        "timestamp": ts,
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
        "mcb_status": True,
    }


def seed_motor(
    motor_id: str,
    name: str = "Motor Induksi Utama",
    location: str = "Production Line A",
    hours: int = 24,
    reset: bool = True,
    seed: int = 42,
    scenario: str = "mixed",
) -> tuple[int, int]:
    """Seed historical and recent telemetry + status logs for a motor."""
    rng = random.Random(seed)
    motor, _ = Motor.objects.get_or_create(
        motor_id=motor_id,
        defaults={"name": name, "location": location},
    )
    ensure_default_thresholds(motor)

    if reset:
        Telemetry.objects.filter(motor=motor).delete()
        StatusLog.objects.filter(motor=motor).delete()

    now = timezone.now()
    start_time = now - timedelta(hours=hours)
    recent_cutoff = now - timedelta(minutes=15)

    timestamps = []
    cursor = start_time
    while cursor < recent_cutoff:
        timestamps.append(cursor)
        cursor += timedelta(minutes=1)

    cursor = recent_cutoff
    while cursor <= now:
        timestamps.append(cursor)
        cursor += timedelta(seconds=5)

    total_span = max((now - start_time).total_seconds(), 1.0)
    telemetry_rows = []
    status_rows = []

    prev_vib = StatusChoices.NORMAL
    prev_temp = StatusChoices.NORMAL

    for idx, ts in enumerate(timestamps):
        progress = (ts - start_time).total_seconds() / total_span
        pt = synthesize_point(ts, progress, rng, scenario=scenario)

        telemetry_rows.append(
            Telemetry(
                motor=motor,
                timestamp=pt["timestamp"],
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
                mcb_status=pt["mcb_status"],
            )
        )

        vib_status, temp_status = evaluate_motor_status(
            motor=motor,
            temperature=pt["temperature"],
            speed_x=pt["speed_x"],
            speed_y=pt["speed_y"],
            speed_z=pt["speed_z"],
            prev_vib_status=prev_vib,
            prev_temp_status=prev_temp,
        )

        if idx == 0 or vib_status != prev_vib or temp_status != prev_temp:
            status_rows.append(
                StatusLog(
                    motor=motor,
                    timestamp=pt["timestamp"],
                    vibration_status=vib_status,
                    temperature_status=temp_status,
                )
            )
            prev_vib = vib_status
            prev_temp = temp_status

    Telemetry.objects.bulk_create(telemetry_rows, batch_size=500)
    StatusLog.objects.bulk_create(status_rows, batch_size=200)
    return len(telemetry_rows), len(status_rows)
