# Manual Drive — قيادة مانيوال

Learn to drive a **manual** car in his Koenigsegg Agera model
(Three.js + Capacitor → Android APK). Fully offline; bilingual Arabic/English UI.
**Two cities**: **Oldham** (high-detail 3D relief from Ahmad's TerraPrinter
STL) and **Castelia City** (Ahmad's full SketchUp city model — every building,
texture and detail preserved, with building collision, a drivable bridge and
the Statue of Liberty). Pick a city on the main menu; lessons, the GTA-style
map/routing and settings work in both.

## The game
- **Landscape only** (locked in the Android manifest; rotate prompt in a
  portrait browser). HUD laid out for landscape: gauges left, prompt and
  buttons top-centre, minimap top-right, steering bottom-left, gear stick
  and pedals bottom-right.
- **Main menu** over a dusk orbit of the car/city: city picker cards
  (Oldham / Castelia, with a loading bar for Castelia's streamed packs),
  Start Driving, Lessons,
  Settings. Pause menu in-game (resume / restart / settings / main menu).
- **Settings**: graphics quality presets (Low/Medium/High/Ultra — pixel
  ratio, shadows, fog/draw distance, clouds), engine volume, steering
  sensitivity, camera distance, Arabic/English language. Persisted in
  localStorage. Default High.
- **Realistic manual drivetrain**: analogue clutch with a marked bite point,
  H-pattern gear stick (1-5, R, N), gear-grind refusal without the clutch,
  stalling (dumped clutch, stopping in gear, lugging), hill rollback,
  engine braking, rev limiter, tachometer + mph speedometer.
- **Smooth, weighty motion**: 120 Hz fixed-timestep physics with render
  interpolation, suspension springs with weight transfer (pitch/roll),
  four-wheel terrain sampling, speed-sensitive steering with grip-limited
  understeer, filtered analogue inputs, lagged chase camera with speed FOV.
- **Whole-city free-roam**: the full 200×200 Oldham relief tile scaled to
  2 km × 2 km, ~816k-triangle heightfield mesh sampled from the original
  564k-triangle STL; the same heightmap drives ground physics. Extreme
  building-extrusion spikes are soft-compressed/smoothed at load, and the
  terrain is coloured as a city (asphalt/concrete, warm rooftops where the
  relief is rough, green only in smooth park pockets) — maps match.
- **GTA-style map**: rotating minimap with route line; tap it for the
  full-screen city map (fills the landscape screen, side panel with
  close/clear/zoom), tap anywhere to set a waypoint. A* routing over the heightmap
  prefers flat ground; violet route on both maps, distance readout,
  arrival detection, light beam at the destination.
- **Guided lessons** in free-roam: start, clutch, 1st, bite point, move
  off, shift 2nd/3rd, smooth stop, hill start, reverse.
- Synthesised engine sound following RPM; gear-grind noise. No audio files.

## Controls
Touch: drag pedals (clutch left, brake, gas — clutch stays where left),
drag steering wheel or hold arrows, tap gear stick, START and HANDBRAKE
buttons, tap minimap for the full map.
Keyboard: W/S gas & brake, Shift (hold) / X (release) clutch, A/D steering,
1-5 / R / N gears, Enter start engine, Space handbrake, V camera,
M map, Esc/P pause.

## Models
`tools/convert_models.py` converts Ahmad's files into `www/js/model-data.js`:
- Koenigsegg OBJ → compact quantised geometry (34,550 verts, 42,888 tris,
  separate steering/spinning wheels, violet/black materials assigned;
  no textures or vertex colours in the source).
- Oldham STL (564,360 tris) → 640×640 heightfield (max-height sampled,
  pinholes filled, relief normalised), ~816k tris when meshed; also the
  physics heightmap and minimap source. Flat central spawn auto-selected.

## Test locally
```sh
cd www && python3 -m http.server 8000
node tests/drivetrain.test.js   # drivetrain unit checks
```

## APK build
Text-only repo: CI generates the Android project (`npx cap add android`,
app id `com.reosuors.manualdrive`), injects icon/splash from `assets/*.b64`,
builds with the runner-preinstalled Android SDK, locks landscape
orientation in the generated manifest, and publishes
`app-debug.apk` as the `v1.1.0` GitHub release. Push to `main` or run the
"Android APK" workflow manually.
