# Shift & Roam — قيادة حرّة ومانيوال

Free-roam driving with a realistic manual gearbox (Three.js + Capacitor → Android APK). Fully offline; bilingual Arabic/English UI.

**Worlds**: **Oldham** (real street plan from Ahmad's TerraPrinter 3MF, rebuilt on a smooth drivable surface with lane paint, refined collision and road-only routing), **Coastal Heights** (a fictional waterfront city with a bridge), and — in the variant with Castelia enabled — **Castelia City** (Ahmad's SketchUp city model, streamed packs with textures and building collision).

**Cars**: four licensed Kenney CC0 3D cars with separate spinning/steering wheels and distinct handling: Formula R (open-wheel), Sprint GT (sedan), Trail XR (SUV), Metro RS (hot hatch).

## The game
- Landscape only. HUD: gauges left, prompt and buttons top-centre, minimap top-right, steering bottom-left, gear stick and pedals bottom-right.
- Garage: world picker, car picker, Manual or Automatic, Start Driving, Lessons, Settings.
- Settings: graphics quality presets (Low/Medium/High/Ultra — render buffer, shadows, fog/draw distance), engine volume, steering sensitivity, camera distance, Arabic/English. Persisted in app storage. Default High.
- Realistic manual drivetrain: analogue clutch with bite point, H-pattern 1–5 + R + N, gear-grind refusal, stalling, hill rollback, engine braking, rev limiter, tachometer + speedometer.
- Automatic mode: D/N/R with safe direction switching.
- GTA-style map: rotating minimap, full-screen map with tap-to-set waypoint, road-only route guidance, safe-road reset button.
- Guided manual lessons. Synthesised engine sound; no audio files.

## Controls
Touch: drag pedals (clutch, brake, gas), drag steering wheel or hold arrows, tap gear stick, START and HANDBRAKE buttons, tap minimap for the full map.
Keyboard: W/S gas & brake, Shift (hold) / X (release) clutch, A/D steering, 1–5 / R / N gears, Enter start engine, Space handbrake, V camera, M map, Esc/P pause. In automatic: G/N/R or the on-screen D/N/R buttons.

## Test locally
```sh
npm test
python3 -m http.server 8000 --directory www
```

## APK build
Text-only repo. Release builds are made locally and signed with the project's release keystore (kept outside this repo): `npm ci`, `npx cap add android`, set `versionCode`/`versionName` in `android/app/build.gradle`, lock `sensorLandscape` in the generated manifest, apply the brand icons from `assets/*.b64`, `npx cap sync android`, `./gradlew -p android assembleRelease`, then sign with apksigner. The legacy CI workflow is unchanged and still produces unsigned-for-release debug APKs; it is not the release path for v3.0.0.

## Credits
See `www/credits/SOURCES.txt` for all asset sources and licenses (Kenney CC0 kits; TerraPrinter export with OpenStreetMap ODbL / Copernicus DEM / Overture Maps data credits).
