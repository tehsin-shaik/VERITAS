"""ROS 2 node that mirrors the gateway's live mission onto ROS 2 topics.

It logs in as the read-only viewer account, so it can watch but never command.
"""

import asyncio
import json
import threading
import urllib.request

import rclpy
from diagnostic_msgs.msg import DiagnosticArray, DiagnosticStatus, KeyValue
from geometry_msgs.msg import PoseStamped
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile
from std_msgs.msg import String

from . import convert


class GatewayBridge(Node):
    def __init__(self):
        super().__init__("edr_gateway_bridge")
        self.gateway_url = self.declare_parameter("gateway_url", "http://127.0.0.1:8787").value
        self.account_id = self.declare_parameter("account", "obs-1").value
        latched = QoSProfile(depth=1, durability=DurabilityPolicy.TRANSIENT_LOCAL)
        self.state_pub = self.create_publisher(String, "edr/mission/state", latched)
        self.event_pub = self.create_publisher(String, "edr/events", 50)
        self.fleet_pub = self.create_publisher(DiagnosticArray, "edr/fleet", 10)
        self.security_pub = self.create_publisher(DiagnosticArray, "edr/security", 10)
        self.pose_pubs = {}
        self.last_state = None

    def _post(self, path, token=None):
        req = urllib.request.Request(f"{self.gateway_url}/api{path}", method="POST")
        req.add_header("content-type", "application/json")
        if token:
            req.add_header("authorization", f"Bearer {token}")
        body = json.dumps({"operatorId": self.account_id}).encode() if token is None else b"{}"
        with urllib.request.urlopen(req, body, timeout=5) as res:
            return json.loads(res.read())

    async def run(self):
        import websockets

        token = self._post("/auth/login")["token"]
        ticket = self._post("/events/ticket", token)["ticket"]
        ws_url = self.gateway_url.replace("http", "ws", 1) + f"/api/events?ticket={ticket}"
        self.get_logger().info(f"watching {self.gateway_url} as {self.account_id}")
        async with websockets.connect(ws_url) as ws:
            async for raw in ws:
                self.on_message(json.loads(raw))

    def on_message(self, message):
        snapshot, events = convert.split_messages(message)
        for event in events:
            self.event_pub.publish(String(data=json.dumps(event)))
        if snapshot:
            self.publish_snapshot(snapshot)

    def publish_snapshot(self, snapshot):
        stamp = self.get_clock().now().to_msg()
        state = convert.mission_state(snapshot)
        if state != self.last_state:
            self.last_state = state
            self.state_pub.publish(String(data=state))
        for pose in convert.drone_poses(snapshot):
            pub = self.pose_pubs.get(pose.drone_id)
            if pub is None:
                topic = f"edr/drones/{pose.drone_id.lower().replace('-', '_')}/pose"
                pub = self.pose_pubs[pose.drone_id] = self.create_publisher(PoseStamped, topic, 10)
            msg = PoseStamped()
            msg.header.stamp = stamp
            msg.header.frame_id = convert.SITE_FRAME
            msg.pose.position.x, msg.pose.position.y, msg.pose.position.z = pose.x, pose.y, pose.z
            msg.pose.orientation.w = 1.0
            pub.publish(msg)
        fleet = DiagnosticArray()
        fleet.header.stamp = stamp
        fleet.status = [
            DiagnosticStatus(
                level=bytes([s.level]),
                name=s.name,
                hardware_id=s.hardware_id,
                message=s.message,
                values=[KeyValue(key=k, value=v) for k, v in s.values.items()],
            )
            for s in convert.fleet_status(snapshot)
        ]
        self.fleet_pub.publish(fleet)
        security = DiagnosticArray()
        security.header.stamp = stamp
        security.status = [
            DiagnosticStatus(
                level=bytes([convert.security_level(snapshot)]),
                name="edr/security",
                message=f"{snapshot['runId']} {snapshot['state']}",
                values=[KeyValue(key=k, value=v) for k, v in convert.security_summary(snapshot).items()],
            )
        ]
        self.security_pub.publish(security)


def main():
    rclpy.init()
    node = GatewayBridge()
    spin = threading.Thread(target=rclpy.spin, args=(node,), daemon=True)
    spin.start()
    try:
        asyncio.run(node.run())
    except KeyboardInterrupt:
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == "__main__":
    main()
