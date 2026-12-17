"""Codec for the temporary subwoofer and center levels (SWL / CTL)."""

import re

MIN_LEVEL = -15.0
MAX_LEVEL = 12.0
LEVEL_STEP = 0.5

CENTER_MIN_LEVEL = -12.0
CENTER_MAX_LEVEL = 12.0


def decode_half_db(parameter: bytes, minimum: float, maximum: float) -> float | None:
    """Decode signed hexadecimal half-dB units, e.g. b"-1E" or b"000"."""
    if not re.fullmatch(rb"(?:[+-][0-9A-Fa-f]{2}|0{2,3})", parameter):
        return None
    level = int(parameter, 16) / 2
    return level if minimum <= level <= maximum else None


def encode_half_db(level: float, minimum: float, maximum: float) -> bytes:
    """Encode a valid half-dB setpoint."""
    if not minimum <= level <= maximum or level * 2 != round(level * 2):
        raise ValueError(f"Expected {minimum:+g} to {maximum:+g} dB in 0.5 dB steps.")
    return f"{round(level * 2):+03X}".encode("ascii")


def decode_level(parameter: bytes) -> float | None:
    """Decode the temporary subwoofer level."""
    return decode_half_db(parameter, MIN_LEVEL, MAX_LEVEL)


def encode_level(level: float) -> bytes:
    """Encode a temporary subwoofer level."""
    return encode_half_db(level, MIN_LEVEL, MAX_LEVEL)
