#!/usr/bin/env python
"""
Demo Data Generator CLI for Electric Motor Predictive Maintenance.

Usage:
    python generate_data.py --reset --hours 24 --scenario mixed
"""
import argparse
import os

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from monitoring.services.demo_seeder import VALID_SCENARIOS, seed_motor  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="Seed demo motor telemetry into SQLite.")
    parser.add_argument("--motor-id", default="motor-01", help="Primary motor ID (default: motor-01)")
    parser.add_argument("--hours", type=int, default=24, help="Hours of history to generate (default: 24)")
    parser.add_argument("--reset", action="store_true", help="Clear existing data for target motor(s) first")
    parser.add_argument(
        "--scenario",
        choices=list(VALID_SCENARIOS),
        default="mixed",
        help="Scenario to simulate (default: mixed)",
    )
    args = parser.parse_args()

    t1, s1 = seed_motor(
        motor_id=args.motor_id,
        name="Motor Induksi Utama",
        location="Production Line A",
        hours=args.hours,
        reset=args.reset,
        seed=42,
        scenario=args.scenario,
    )
    print(f"[generate_data] {args.motor_id}: inserted {t1} telemetry rows and {s1} status log entries.")

    t2, s2 = seed_motor(
        motor_id="motor-02",
        name="Motor Pompa Pendingin",
        location="Cooling Station B",
        hours=args.hours,
        reset=args.reset,
        seed=99,
        scenario=args.scenario,
    )
    print(f"[generate_data] motor-02: inserted {t2} telemetry rows and {s2} status log entries.")
    print("[generate_data] Done. System remains ready for live MQTT telemetry.")


if __name__ == "__main__":
    main()
