import math
from monitoring.models import (
    DEFAULT_THRESHOLDS,
    Motor,
    StatusChoices,
    ThresholdConfig,
    ThresholdParameter,
)

# Hysteresis margins to prevent status flickering near thresholds
HYSTERESIS_MARGINS = {
    ThresholdParameter.TEMPERATURE: 2.0,
    ThresholdParameter.VIBRATION: 0.3,
}


def compute_vibration_rms(speed_x: float, speed_y: float, speed_z: float) -> float:
    """Compute Root Mean Square (RMS) vibration from 3-axis speed readings."""
    return math.sqrt((speed_x ** 2 + speed_y ** 2 + speed_z ** 2) / 3.0)


def ensure_default_thresholds(motor: Motor) -> dict:
    """Fetch or create default ThresholdConfig records for a motor."""
    configs = {}
    for param, defaults in DEFAULT_THRESHOLDS.items():
        obj, _ = ThresholdConfig.objects.get_or_create(
            motor=motor,
            parameter=param,
            defaults={
                "warning_value": defaults["warning_value"],
                "critical_value": defaults["critical_value"],
            },
        )
        configs[param] = obj
    return configs


def evaluate_with_hysteresis(
    value: float,
    warning_val: float,
    critical_val: float,
    previous_status: str,
    hysteresis: float,
) -> str:
    """
    Evaluate status (normal / warning / critical) with simple hysteresis
    so status does not flicker when readings hover around a threshold.
    """
    if previous_status == StatusChoices.CRITICAL:
        if value >= critical_val - hysteresis:
            return StatusChoices.CRITICAL
        if value >= warning_val - hysteresis:
            return StatusChoices.WARNING
        return StatusChoices.NORMAL

    if previous_status == StatusChoices.WARNING:
        if value >= critical_val:
            return StatusChoices.CRITICAL
        if value >= warning_val - hysteresis:
            return StatusChoices.WARNING
        return StatusChoices.NORMAL

    # Previous was NORMAL (or unknown)
    if value >= critical_val:
        return StatusChoices.CRITICAL
    if value >= warning_val:
        return StatusChoices.WARNING
    return StatusChoices.NORMAL


def evaluate_motor_status(
    motor: Motor,
    temperature: float,
    speed_x: float,
    speed_y: float,
    speed_z: float,
    prev_vib_status: str = StatusChoices.NORMAL,
    prev_temp_status: str = StatusChoices.NORMAL,
) -> tuple[str, str]:
    """Evaluate both vibration and temperature status for a motor."""
    thresholds = ensure_default_thresholds(motor)

    vib_rms = compute_vibration_rms(speed_x, speed_y, speed_z)
    vib_cfg = thresholds[ThresholdParameter.VIBRATION]
    temp_cfg = thresholds[ThresholdParameter.TEMPERATURE]

    vib_status = evaluate_with_hysteresis(
        value=vib_rms,
        warning_val=vib_cfg.warning_value,
        critical_val=vib_cfg.critical_value,
        previous_status=prev_vib_status,
        hysteresis=HYSTERESIS_MARGINS[ThresholdParameter.VIBRATION],
    )

    temp_status = evaluate_with_hysteresis(
        value=temperature,
        warning_val=temp_cfg.warning_value,
        critical_val=temp_cfg.critical_value,
        previous_status=prev_temp_status,
        hysteresis=HYSTERESIS_MARGINS[ThresholdParameter.TEMPERATURE],
    )

    return vib_status, temp_status
