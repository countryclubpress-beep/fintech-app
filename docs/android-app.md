# Android App (Capacitor)

This repository packages the existing web application as a native Android app
with Capacitor. The web app, backend functions, Supabase configuration and
Vercel settings are unchanged.

## Summary

| Item | Value |
| --- | --- |
| Application ID | `com.countryclubpress.fintechapp` |
| App name | `Cash App` |
| Capacitor | 9.x (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`) |
| Minimum Android | 8.0 (API 26) |
| Compile / target SDK | 37 |
| Version | From `package.json` (`version` -> `versionName`, `versionCode` in `android/app/build.gradle`) |
| Production origin | https://fintech-app-pied-six.vercel.app |
| Release tag | `android-v<version>` |
| Release assets | `cash-app-v<version>.apk`, `cash-app-v<version>.apk.sha256` |

## How the Android app loads the web app

`capacitor.config.ts` sets `server.url` to the production Vercel origin
(`https://fintech-app-pied-six.vercel.app`). The Android WebView therefore loads
the deployed app directly, exactly like a browser visit to production. Because
the page, API routes and Supabase calls share this one HTTPS origin:

- session cookies (`HttpOnly`, `Secure`, `SameSite=Lax`) work as on the web,
- `/api/*` requests and server-sent events go to the same production origin,
- the Supabase backend connection and auth rules stay as deployed,
- no local server, second database or second auth system is used.

Only HTTPS is allowed. `android:usesCleartextTraffic="false"` in
`AndroidManifest.xml` and `res/xml/network_security_config.xml` block cleartext
traffic. `allowNavigation` is limited to the production host.

## Branding

The native launcher icon and launch screen reuse the existing brand logo and
colors from `public/logo.svg`: black background (`#131315`), Cash green
(`#00E000`) rounded mark, white dollar sign. Resources are vector drawables
(`res/drawable/ic_launcher_foreground.xml`, `res/drawable/splash.xml`,
`res/values/ic_launcher_background.xml`, `res/values/colors.xml`,
`res/values/styles.xml`) plus adaptive icon descriptors in
`res/mipmap-anydpi-v26/`. No PNG image assets are committed.

## Versioning

- `versionName` = `version` in `package.json` (currently `1.0.0`).
- `versionCode` is set in `android/app/build.gradle` and must increase for each
  release (currently `1`).
- A push to `main` that changes Android/web inputs, or a manual
  `workflow_dispatch` run, builds the release.

## Release signing

The workflow signs the release APK with a keystore supplied only through
GitHub Actions secrets. Nothing secret is committed; `*.jks`, `*.keystore` and
`key.properties` are ignored.

Required repository secrets:

| Secret | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64 of the release keystore (`.jks`/`.keystore`, PKCS12) |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias in the keystore |
| `ANDROID_KEY_PASSWORD` | Key password |

`android/app/build.gradle` reads these values from `ANDROID_KEYSTORE_PATH`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`
environment variables, which the workflow sets from the secrets above.

To rotate the signing key: create a new keystore, update the four secrets, then
run the workflow with `workflow_dispatch`. Keep the keystore safe; Android only
accepts updates signed with the same key.

## GitHub Actions workflow

`.github/workflows/android-release.yml` runs on `ubuntu-latest`:

- Steps: `npm ci` -> `npm run build` -> `npx cap sync android` -> Gradle
  `assembleRelease` -> `apksigner verify` -> SHA-256 checksum -> GitHub
  Release.
- Tools: Node 24, Java 21, Gradle 9.8.2 (`gradle/actions/setup-gradle`), Android
  SDK platform 37.0 and build-tools 37.0.0.
- Output: GitHub Release `Cash App Android v<version>` with tag
  `android-v<version>` and assets `cash-app-v<version>.apk` and
  `cash-app-v<version>.apk.sha256`.
- Download URL pattern:
  `https://github.com/countryclubpress-beep/fintech-app/releases/download/android-v<version>/cash-app-v<version>.apk`

The repository is public, so GitHub Release assets download without a GitHub
login. If the repository is changed back to private, release downloads will
require a GitHub login (or host the APK on another public file host).

## Install on Android

1. Open the APK download link on the Android phone or tablet.
2. Download `cash-app-v<version>.apk`.
3. Open the downloaded file. If Android asks, allow installs from the browser
   or file manager (Settings -> Apps -> Special access -> Install unknown apps).
4. Tap **Install**, then open **Cash App**.
5. Sign in with the existing account. The app loads the production site over
   HTTPS and uses the same Supabase backend as the website.

Optional: compare the SHA-256 of the downloaded file with the published
`.sha256` asset.
