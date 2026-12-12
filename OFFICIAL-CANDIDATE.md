# Shift & Roam 3.0.0 - official release candidate (staged, not published)

This snapshot applies the reviewed private-review changes to the official
package identity. Nothing here has been pushed or published.

- Package: com.reosuors.manualdrive (unchanged - same app identity as v1.x/v2.x)
- Display name: Shift & Roam (was "Manual Drive"), new brand icon and splash
- versionCode 3 / versionName 3.0.0 (first real versionCode bump; all previous
  CI releases were versionCode 1)
- Worlds: Oldham (rebuilt drivable surface, collision, road-only routing,
  safe reset) + Coastal Heights (new fictional city). Castelia stays out of
  this baseline candidate; the optional Castelia variant sets
  `window.CASTELIA_AVAILABLE = true` in `www/js/review-config.js` and adds
  `www/data/castelia/` (the exact bytes shipped in the official v2.0.0 APK).
- Four Kenney CC0 cars, manual + automatic, four quality presets, bilingual UI.
- allowBackup=true kept (Google Auto Backup may carry settings through the
  required uninstall/reinstall; not guaranteed).

Build (Java 17, Android SDK 34): `npm ci`, `npx cap add android`, set
versionCode/versionName in `android/app/build.gradle` (3 / 3.0.0), lock
`sensorLandscape`, apply icons from `assets/*.b64` (see
.github/workflows/android.yml), `npx cap sync android`,
`./gradlew -p android assembleDebug`.
