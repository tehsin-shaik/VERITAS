from edr_ros2 import convert


def drone(**over):
    d = {
        "id": "ER-02",
        "status": "ASSIGNED",
        "attestation": "VALID",
        "trust": 100.0,
        "batteryPct": 88.0,
        "airborne": True,
        "gnssIsolated": False,
        "pos": {"x": 120.0, "y": 80.0, "z": 25.0},
    }
    d.update(over)
    return d


def snapshot(*drones, **over):
    s = {
        "runId": "run-1",
        "state": "EN_ROUTE",
        "terminal": False,
        "swarm": True,
        "drones": list(drones),
        "security": {
            "firstDetectionS": None,
            "minTrust": 100.0,
            "commandsRejected": 0,
            "telemetryRejected": 0,
            "heartbeatsRejected": 3,
            "accusationsRejected": 0,
            "swarmQuarantines": 0,
        },
    }
    s.update(over)
    return s


def test_pose_is_site_enu():
    [p] = convert.drone_poses(snapshot(drone()))
    assert (p.drone_id, p.x, p.y, p.z) == ("ER-02", 120.0, 80.0, 25.0)


def test_quarantine_is_an_error_and_low_trust_a_warning():
    s = snapshot(drone(status="QUARANTINED"), drone(id="ER-03", trust=30.0), drone(id="ER-04"))
    levels = [f.level for f in convert.fleet_status(s)]
    assert levels == [convert.ERROR, convert.WARN, convert.OK]
    assert convert.fleet_status(s)[0].message == "quarantined"
    assert convert.security_level(s) == convert.ERROR


def test_security_counters():
    v = convert.security_summary(snapshot(drone()))
    assert v["heartbeats_rejected"] == "3"
    assert v["swarm_checks"] == "true"


def test_gateway_messages():
    s = snapshot(drone())
    assert convert.split_messages({"type": "hello", "snapshot": s, "events": [{"seq": 1}]}) == (
        s,
        [{"seq": 1}],
    )
    assert convert.split_messages({"type": "event", "event": {"seq": 2}}) == (None, [{"seq": 2}])
    assert convert.split_messages({"type": "advice", "advice": {}}) == (None, [])
    assert convert.mission_state(snapshot(drone(), state="RESOLVED", terminal=True)) == "RESOLVED (closed)"
