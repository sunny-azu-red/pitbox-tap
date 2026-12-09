# Pitbox Tap firmware (ESP32-C3)

Not started. It begins at phase 6 of [../docs/ROADMAP.md](../docs/ROADMAP.md), once the probe has shown how the odometer is read.

It reads and relays, nothing more:
- It reads the odometer from the bike's CAN bus, and the VIN and the unit when it can find them, keeping to the bike-safety rules in [../docs/SPEC.md](../docs/SPEC.md), "Firmware requirements".
- It advertises the Pitbox Tap BLE service with its dongle ID (the ESP32-C3's factory MAC), so the companion finds it by itself.
- It knows nothing about pitbox-app or vehicles: the companion does that.

What each part does: [../docs/ROADMAP.md](../docs/ROADMAP.md#who-does-what), "Who does what".
