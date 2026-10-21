from setuptools import setup

package_name = "edr_ros2"

setup(
    name=package_name,
    version="0.1.0",
    packages=[package_name],
    data_files=[
        ("share/ament_index/resource_index/packages", ["resource/" + package_name]),
        ("share/" + package_name, ["package.xml"]),
    ],
    install_requires=["setuptools"],
    zip_safe=True,
    maintainer="Tehsin Shaik",
    maintainer_email="tehsinshaikk@gmail.com",
    description="ROS 2 topics for the emergency drone response gateway",
    license="MIT",
    tests_require=["pytest"],
    entry_points={
        "console_scripts": [
            "gateway_bridge = edr_ros2.gateway_bridge:main",
        ],
    },
)
