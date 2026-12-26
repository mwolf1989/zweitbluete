# /// script
# requires-python = ">=3.11"
# dependencies = ["bleak>=0.22"]
# ///
"""Send a firmware image to a smartGarten over its BLE OTA service
(4010 / 4011, see docs/protocol.md).

Without --write the script only connects, reads the firmware version and
prints what it would send. It refuses any image other than the vendor's
1.10.0 unless --allow-other-image is given.

    uv run tools/ble_ota.py                     # look, write nothing
    uv run tools/ble_ota.py --simulate          # full run against a stand-in, no Bluetooth
    uv run tools/ble_ota.py --write             # flash the vendor image
    uv run tools/ble_ota.py --write --allow-other-image path/to/firmware.bin

Data goes out as write-with-response, which paces itself. The original app
used write-without-response with a 50 ms pause; --no-response does the same.
"""
import argparse
import asyncio
import hashlib
import sys
from pathlib import Path

SERVICE = "71d7fe50-a841-4c27-9a80-5307bee17c2a"
VERSION = "b9544000-3156-4921-a5c3-ed399d9b4433"
OTA_RX = "b9544010-3156-4921-a5c3-ed399d9b4433"
OTA_STATUS = "b9544011-3156-4921-a5c3-ed399d9b4433"

VENDOR_IMAGE = (
    Path(__file__).resolve().parent.parent
    / "apk/de.simpleplant.smartgarten/assets/flutter_assets/assets/firmware/firmware.bin"
)
VENDOR_SHA256 = "eeb9611464184ba36a3c686c7cfad998013ee9287093ed2973d0077aee8a6321"

PART = 16000  # bytes per part, as in the original app
BLOCK = 500  # bytes of data per write, as in the original app

ABORT, START, DATA, PART_DONE = 0xFD, 0xFF, 0xFB, 0xFC
READY, PART_OK, INSTALLING, FINISHED = 0xAA, 0xF1, 0xF2, 0x0F

UPDATE_ERRORS = [
    "ok", "write", "erase", "read", "space", "size", "stream", "md5",
    "magic byte", "activate", "no partition", "bad argument", "abort",
]


def check_image(image: bytes) -> str:
    """Return the image's SHA-256, or exit if it is not a complete ESP32 app image."""
    if len(image) < 1024 or image[0] != 0xE9:
        sys.exit("not an ESP32 app image (magic byte is not e9)")
    if image[0x17] == 1 and hashlib.sha256(image[:-32]).digest() != image[-32:]:
        sys.exit("the SHA-256 at the end of the image does not match: file is damaged")
    return hashlib.sha256(image).hexdigest()


class SimulatedGarden:
    """Stand-in that follows BleOtaService::onWrite of firmware 1.10.0."""

    def __init__(self) -> None:
        self.received = bytearray()
        self.size = self.parts = 0
        self.notify = lambda data: None

    async def subscribe(self, callback) -> None:
        self.notify = callback

    async def write(self, data: bytes, response: bool) -> None:
        kind = data[0]
        if kind == ABORT:
            self.received.clear()
        elif kind == START:
            self.parts = int.from_bytes(data[3:5], "big")
            self.size = int.from_bytes(data[5:9], "big")
            self.received.clear()
            self.notify(bytes([READY, 0]))
        elif kind == DATA:
            self.received += data[2:]
        elif kind == PART_DONE:
            part = int.from_bytes(data[1:3], "big")
            if part < self.parts - 1:
                self.notify(bytes([PART_OK]) + (part + 1).to_bytes(2, "big"))
            elif part == self.parts - 1:
                self.notify(bytes([INSTALLING]) + (part + 1).to_bytes(2, "big"))
                self.notify(bytes([FINISHED, 0 if len(self.received) == self.size else 5]))


class BleGarden:
    def __init__(self, client) -> None:
        self.client = client
        self.mtu_size = client.mtu_size

    async def read_version(self) -> str:
        return bytes(await self.client.read_gatt_char(VERSION)).decode("ascii", "replace")

    async def subscribe(self, callback) -> None:
        await self.client.start_notify(OTA_STATUS, lambda _, data: callback(bytes(data)))

    async def write(self, data: bytes, response: bool) -> None:
        await self.client.write_gatt_char(OTA_RX, data, response=response)


async def next_status(queue: asyncio.Queue, wanted: set[int], timeout: float) -> bytes:
    """Wait for a status whose first byte is in `wanted`. FINISHED always ends the wait."""
    while True:
        try:
            message = await asyncio.wait_for(queue.get(), timeout)
        except asyncio.TimeoutError:
            raise RuntimeError(f"no answer from the device within {timeout:.0f} s") from None
        if message[0] in wanted or message[0] == FINISHED:
            return message


async def send(garden, image: bytes, block: int, response: bool) -> None:
    parts = -(-len(image) // PART)
    statuses: asyncio.Queue[bytes] = asyncio.Queue()
    await garden.subscribe(statuses.put_nowait)

    await garden.write(bytes([ABORT]), True)
    start = bytes([START]) + block.to_bytes(2, "big") + parts.to_bytes(2, "big") + len(image).to_bytes(4, "big")
    try:
        await garden.write(start, True)
        answer = await next_status(statuses, {READY}, 15)
        if answer[0] == FINISHED:
            raise RuntimeError(f"device refused the update: {error_name(answer[1])}")

        for part in range(parts):
            chunk = image[part * PART : (part + 1) * PART]
            for index, offset in enumerate(range(0, len(chunk), block)):
                await garden.write(bytes([DATA, index & 0xFF]) + chunk[offset : offset + block], response)
                if not response:
                    await asyncio.sleep(0.05)
            await garden.write(bytes([PART_DONE]) + part.to_bytes(2, "big"), True)
            if part < parts - 1:
                answer = await next_status(statuses, {PART_OK}, 15)
                if answer[0] == FINISHED:
                    raise RuntimeError(f"device stopped the update: {error_name(answer[1])}")
                print(f"\r{100 * (part + 1) / parts:5.1f} %", end="", flush=True)
        print("\r100.0 %  sent, device is installing", flush=True)
    except BaseException:
        # Leave the device out of its half-written update before giving up.
        try:
            await garden.write(bytes([ABORT]), True)
            print("\nupdate aborted on the device; the running firmware is untouched", flush=True)
        except Exception as error:
            print(f"\ncould not send the abort: {error}", flush=True)
        # Vendor 1.10.0 keeps its sensors and light plan paused after an abort.
        print("Unplug the garden and plug it in again, or the light plan and the sensors may stand still.\n"
              "The other slot now holds an incomplete firmware: there is no way back until an image "
              "has been sent completely.", flush=True)
        raise

    answer = await next_status(statuses, set(), 90)
    if answer[1] != 0:
        raise RuntimeError(f"device finished with an error: {error_name(answer[1])}")
    print("device reports success and restarts", flush=True)


def error_name(code: int) -> str:
    return f"{UPDATE_ERRORS[code]} ({code})" if code < len(UPDATE_ERRORS) else str(code)


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("image", nargs="?", type=Path, default=VENDOR_IMAGE)
    parser.add_argument("--write", action="store_true", help="really send the image to the device")
    parser.add_argument("--simulate", action="store_true", help="run against a stand-in, no Bluetooth")
    parser.add_argument("--allow-other-image", action="store_true", help="accept an image that is not vendor 1.10.0")
    parser.add_argument("--no-response", action="store_true", help="send data without response, 50 ms apart")
    parser.add_argument("--overwrite-vendor-slot", action="store_true",
                        help="send a non-vendor image although the device is not running 1.10.0")
    args = parser.parse_args()

    # A plain look at the device works without an image.
    image = None
    if args.image.is_file():
        image = args.image.read_bytes()
        digest = check_image(image)
        is_vendor = digest == VENDOR_SHA256
        print(f"image      {args.image.name}, {len(image)} bytes, {-(-len(image) // PART)} parts")
        print(f"sha256     {digest}  ({'vendor 1.10.0' if is_vendor else 'NOT the vendor image'})")
        if not is_vendor and not args.allow_other_image:
            sys.exit("refusing an image that is not vendor 1.10.0; pass --allow-other-image to override")
    elif args.write or args.simulate or args.image != VENDOR_IMAGE:
        sys.exit(f"no image at {args.image}. The vendor image is not part of this repository; "
                 "unpack the original app into apk/ or pass the path of an image")

    if args.simulate:
        garden = SimulatedGarden()
        await send(garden, image, BLOCK, not args.no_response)
        print("simulation ok" if bytes(garden.received) == image else "SIMULATION MISMATCH")
        return

    from bleak import BleakClient, BleakScanner

    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: SERVICE in adv.service_uuids, timeout=20
    )
    if device is None:
        sys.exit("smartGarten not found")

    async with BleakClient(device) as client:
        # On Linux bleak reports an MTU of 23 until it is asked to look it up.
        acquire_mtu = getattr(client._backend, "_acquire_mtu", None)
        if acquire_mtu is not None:
            await acquire_mtu()
        garden = BleGarden(client)
        # A write carries 3 bytes of ATT header and 2 bytes of our own.
        block = min(BLOCK, garden.mtu_size - 5)
        running = await garden.read_version()
        print(f"device     {device.name}, firmware {running}, mtu {garden.mtu_size}, block {block}")
        if block < 20:
            sys.exit("MTU too small")
        if image is None:
            print("nothing written; there is no image to send")
            return
        # An update goes into the slot the device is not running from. While
        # another firmware runs, that slot holds the vendor's 1.10.0, the
        # only copy the failsafe can return to.
        if not is_vendor and running != "1.10.0" and not args.overwrite_vendor_slot:
            sys.exit("refusing: the device is not running vendor 1.10.0, so this image would replace "
                     "the vendor copy in the other slot. Send the vendor image first, or pass "
                     "--overwrite-vendor-slot")
        if is_vendor and running != "1.10.0":
            print("note       the other slot normally still holds the vendor firmware; "
                  "'ble_maintenance.py other-slot' returns to it without sending anything")
        if not args.write:
            print("nothing written; pass --write to send the image")
            return
        await send(garden, image, block, not args.no_response)

    await asyncio.sleep(8)
    device = await BleakScanner.find_device_by_filter(
        lambda d, adv: SERVICE in adv.service_uuids, timeout=40
    )
    if device is None:
        sys.exit("device did not come back within 40 s")
    async with BleakClient(device) as client:
        print(f"after      firmware {await BleGarden(client).read_version()}")


try:
    asyncio.run(main())
except RuntimeError as error:
    sys.exit(f"failed: {error}")
