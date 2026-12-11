# /// script
# requires-python = ">=3.11"
# dependencies = ["bleak>=0.22"]
# ///
"""Talk to the maintenance characteristic of the Zweitbluete firmware
(4f00, see docs/firmware/maintenance.md). The vendor firmware does not
have it; the script says so and stops.

    uv run tools/ble_maintenance.py              # show build, partitions, settings
    uv run tools/ble_maintenance.py confirm      # keep this build
    uv run tools/ble_maintenance.py other-slot   # boot the firmware in the other slot
    uv run tools/ble_maintenance.py restart
"""
import asyncio
import sys

from bleak import BleakClient, BleakScanner

SERVICE = "71d7fe50-a841-4c27-9a80-5307bee17c2a"
VERSION = "b9544000-3156-4921-a5c3-ed399d9b4433"
MAINTENANCE = "b9544f00-3156-4921-a5c3-ed399d9b4433"

COMMANDS = {"confirm": 0x01, "other-slot": 0x02, "restart": 0x03}
PAGES = {"build": 0x10, "partitions": 0x11, "settings": 0x12}


async def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "show"
    if command != "show" and command not in COMMANDS:
        sys.exit(f"unknown command {command!r}; use show, {', '.join(COMMANDS)}")

    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: SERVICE in adv.service_uuids, timeout=20
    )
    if device is None:
        sys.exit("smartGarten not found")

    async with BleakClient(device) as client:
        version = bytes(await client.read_gatt_char(VERSION)).decode("ascii", "replace")
        print(f"device     {device.name}, firmware {version}", flush=True)
        if client.services.get_characteristic(MAINTENANCE) is None:
            sys.exit("no maintenance characteristic: this is the vendor firmware")

        if command == "show":
            for name, page in PAGES.items():
                await client.write_gatt_char(MAINTENANCE, bytes([page]), response=True)
                text = bytes(await client.read_gatt_char(MAINTENANCE)).decode("ascii", "replace")
                print(f"--- {name}\n{text.rstrip()}", flush=True)
            return

        await client.write_gatt_char(MAINTENANCE, bytes([COMMANDS[command]]), response=True)
        if command == "confirm":
            await client.write_gatt_char(MAINTENANCE, bytes([PAGES["build"]]), response=True)
            print(bytes(await client.read_gatt_char(MAINTENANCE)).decode("ascii", "replace").rstrip())
        else:
            print("sent; the device restarts in a second", flush=True)


asyncio.run(main())
