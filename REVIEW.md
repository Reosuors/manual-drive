# Shift & Roam: private Android review

This is an updated snapshot of the Manual Drive private review. Its gameplay baseline was verified byte-for-byte against the previous Android package's embedded web app, excluding generated Cordova stubs. The upstream repository and existing installs were not changed. This archive includes all processed assets required to play; it excludes the raw Oldham 3MF, the earlier San Francisco archive and the existing Castelia packs.

## Play and test locally

```sh
npm test
python3 -m http.server 8000 --directory www
```

Open http://localhost:8000 in landscape Chrome. Both maps and all four Kenney cars work offline. Select Manual or Automatic from the garage. Keyboard: W/S accelerate/brake, A/D steer, Shift clutch down, X releases clutch, 1–5 select gears, Enter starts/stops the engine, Space toggles the handbrake, M opens the map, V switches camera, and P pauses. In automatic, G/N/R select modes. The on-screen wheel, arrows and pedals are available on touchscreens. Lessons use the manual gearbox. Four graphics presets are in Settings. Settings are stored in this app's own storage.

## Android build

Use Java 17 with Android SDK 34. In a clean copy: `npm ci`, `npx cap add android`, `python3 tools/brand_android.py`, `npx cap sync android`, then `cd android && ./gradlew :app:assembleDebug`. The branding script requires Pillow and ImageMagick. The resulting separate debug package is `com.reosuors.shiftandroam.review` with launcher label `Shift & Roam`, version `3.0-review`, and landscape orientation. Build-generated Android files and signing keys are deliberately not included. The review APK is not an official store release or an update to the older installations, and settings do not migrate across those package IDs. If compiling twice on different machines, Android may reject updating a debug package if the signature changes.

## Oldham and asset credits

3MF relief offsets were designed for printing. This build preserves the source plan and major building meshes, but replaces the visibly raised road/land layers with a shared smoothed drive surface, finer footprint masks and road-only route guides. The result is an adaptation, not a survey-grade simulator. Narrow lanes, mapped coverage and some collision contours still reflect the input. `python3 tools/oldham_drive.py ORIGINAL.3mf` regenerates the revised Oldham layers if you have the original; it requires NumPy, SciPy, Pillow, and g++. The existing packed building mesh is already included. `www/credits/SOURCES.txt` carries attribution and the Kenney packs' licenses. TerraPrinter's export terms permit reuse with data credits; public distribution still requires checking the applicable underlying data terms for the modified datasets. The brand mark and road treatment were made for this build. No Play Store or trademark clearance is asserted.
