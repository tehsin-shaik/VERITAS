"""Pure mapping from gateway messages to ROS 2 message fields. No rclpy, so it is unit-testable."""

from dataclasses import dataclass, field

# diagnostic_msgs/DiagnosticStatus levels
OK, WARN, ERROR, STALE = 0, 1, 2, 3

# Gateway site frame is east-north-up metres, the same convention as ROS REP 103.
SITE_FRAME = "edr_site"


@dataclass
class PoseFields:
    drone_id: str
    x: float
    y: float
    z: float


@dataclass
class DroneStatusFields:
    name: str
    hardware_id: str
    level: int
    message: str
    values: dict = field(default_factory=dict)


def drone_level(drone: dict) -> int:
    if drone["status"] == "QUARANTINED":
        return ERROR
    if drone["attestation"] != "VALID":
        return STALE
    if drone["trust"] < 50 or drone.get("gnssIsolated"):
        return WARN
    return OK


def drone_poses(snapshot: dict) -> list:
    """Each drone's true simulated position, in the site frame."""
    return [PoseFields(d["id"], *(float(d["pos"][k]) for k in "xyz")) for d in snapshot["drones"]]


def fleet_status(snapshot: dict) -> list:
    """One diagnostic entry per drone: trust, status and navigation state."""
    out = []
    for d in snapshot["drones"]:
        level = drone_level(d)
        message = "quarantined" if d["status"] == "QUARANTINED" else f"trust {round(d['trust'])}"
        out.append(
            DroneStatusFields(
                name=f"edr/{d['id']}",
                hardware_id=d["id"],
                level=level,
                message=message,
                values={
                    "status": d["status"],
                    "attestation": d["attestation"],
                    "trust": f"{d['trust']:.1f}",
                    "battery_pct": f"{d['batteryPct']:.1f}",
                    "airborne": str(d["airborne"]).lower(),
                    "gnss_isolated": str(d["gnssIsolated"]).lower(),
                },
            )
        )
    return out


def mission_state(snapshot: dict) -> str:
    return f"{snapshot['state']}" + (" (closed)" if snapshot["terminal"] else "")


def security_summary(snapshot: dict) -> dict:
    """Swarm and attack counters, as diagnostic key/values."""
    s = snapshot["security"]
    return {
        "swarm_checks": str(snapshot.get("swarm", False)).lower(),
        "min_trust": f"{s['minTrust']:.1f}",
        "commands_rejected": str(s["commandsRejected"]),
        "telemetry_rejected": str(s["telemetryRejected"]),
        "heartbeats_rejected": str(s.get("heartbeatsRejected", 0)),
        "accusations_rejected": str(s.get("accusationsRejected", 0)),
        "swarm_quarantines": str(s.get("swarmQuarantines", 0)),
    }


def security_level(snapshot: dict) -> int:
    s = snapshot["security"]
    if any(d["status"] == "QUARANTINED" for d in snapshot["drones"]):
        return ERROR
    return WARN if s.get("firstDetectionS") is not None else OK


def split_messages(message: dict) -> tuple:
    """(snapshot or None, events) from one gateway WebSocket message."""
    kind = message.get("type")
    if kind == "hello":
        return message.get("snapshot"), list(message.get("events") or [])
    if kind == "frame":
        return message["snapshot"], []
    if kind == "event":
        return None, [message["event"]]
    return None, []
