import math
from datetime import datetime, timezone
from django.utils.dateparse import parse_datetime

REQUIRED_NUMERIC_FIELDS = {
    "temperature": (-50.0, 300.0),
    "speed_x": (0.0, 500.0),
    "speed_y": (0.0, 500.0),
    "speed_z": (0.0, 500.0),
    "noise": (0.0, 500.0),
}

OPTIONAL_NUMERIC_FIELDS = {
    "displacement_x": (0.0, 500.0, 0.0),
    "displacement_z": (0.0, 500.0, 0.0),
    "voltage": (0.0, 1000.0, 380.0),
    "current": (0.0, 500.0, 12.4),
    "frequency": (0.0, 120.0, 50.0),
}


class PayloadValidationError(ValueError):
    """Raised when an incoming MQTT telemetry payload fails validation."""


def validate_telemetry_payload(data: dict) -> dict:
    """Validate required fields, numeric types, and reasonable physical ranges."""
    if not isinstance(data, dict):
        raise PayloadValidationError("Payload must be a JSON object.")

    motor_id = data.get("motor_id")
    if not isinstance(motor_id, str) or not motor_id.strip():
        raise PayloadValidationError("Missing or invalid 'motor_id'.")

    raw_ts = data.get("timestamp")
    if not isinstance(raw_ts, str) or not raw_ts.strip():
        raise PayloadValidationError("Missing or invalid 'timestamp'.")

    parsed_ts = parse_datetime(raw_ts)
    if parsed_ts is None:
        raise PayloadValidationError(f"Unparseable ISO timestamp: {raw_ts!r}")
    if parsed_ts.tzinfo is None:
        parsed_ts = parsed_ts.replace(tzinfo=timezone.utc)

    cleaned = {
        "motor_id": motor_id.strip(),
        "timestamp": parsed_ts,
    }

    for field, (min_val, max_val) in REQUIRED_NUMERIC_FIELDS.items():
        if field not in data:
            raise PayloadValidationError(f"Missing required field '{field}'.")
        val = data[field]
        # Reject booleans (bool is a subclass of int in Python)
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise PayloadValidationError(f"Field '{field}' must be numeric, got {type(val).__name__}.")
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            raise PayloadValidationError(f"Field '{field}' is NaN or Inf.")
        if num < min_val or num > max_val:
            raise PayloadValidationError(
                f"Field '{field}'={num} out of reasonable range [{min_val}, {max_val}]."
            )
        cleaned[field] = num

    for field, (min_val, max_val, default_val) in OPTIONAL_NUMERIC_FIELDS.items():
        if field not in data or data[field] is None:
            cleaned[field] = default_val
            continue
        val = data[field]
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise PayloadValidationError(f"Field '{field}' must be numeric, got {type(val).__name__}.")
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            raise PayloadValidationError(f"Field '{field}' is NaN or Inf.")
        if num < min_val or num > max_val:
            raise PayloadValidationError(
                f"Field '{field}'={num} out of reasonable range [{min_val}, {max_val}]."
            )
        cleaned[field] = num

    mcb_raw = data.get("mcb_status", True)
    if not isinstance(mcb_raw, bool):
        raise PayloadValidationError("Field 'mcb_status' must be a boolean.")
    cleaned["mcb_status"] = mcb_raw

    zone_raw = data.get("zone", "")
    cleaned["zone"] = str(zone_raw).strip() if zone_raw is not None else ""

    cond_raw = data.get("condition", "")
    cleaned["condition"] = str(cond_raw).strip() if cond_raw is not None else ""

    return cleaned
