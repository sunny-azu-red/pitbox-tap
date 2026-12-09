# Pitbox Tap companion (Android)

Not started. It is phase 8 of [../docs/ROADMAP.md](../docs/ROADMAP.md).

The app that keeps each bike's odometer up to date in pitbox-app:
- It finds the Pitbox Tap dongles in range by itself and shows whether each saved vehicle is connected.
- It saves a dongle as a vehicle (name, VIN, unit) once pitbox-app confirms the VIN and unit.
- It syncs the odometer to pitbox-app, by hand or in the background, and keeps a history of each sync.
- Its settings hold pitbox-app's address and how often the automatic sync runs.

It is not the probe ([../probe/](../probe/)), which reads a bike through a Vgate adapter for research.

What each part does: [../docs/ROADMAP.md](../docs/ROADMAP.md#who-does-what), "Who does what". The full design: phase 8 there.
