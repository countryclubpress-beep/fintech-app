# Android app (Capacitor)

Date: 2026-12-30

## Summary

The existing Vite web app is packaged as a Capacitor Android app.

| Item | Value |
| --- | --- |
| Application ID | `com.countryclubpress.fintechapp` |
| App name | Cash App |
| Web app / backend origin | `https://fintech-app-pied-six.vercel.app` |
| Minimum Android | Android 8.0 (API 26) |
| Version name | `package.json` version (`1.0.0`) |
| Version code | `1` in `android/app/build.gradle` |
| Release tag | `android-v<version>` (for example `android-v1.0.0`) |
| APK asset | `cash-app-v<version>.apk` (for example `cash-app-v1.0.0.apk`) |

## How the app talks to production

`capacitor.config.ts` sets `server.url` to the public production HTTPS site
(`https://fintech-app-pied-six.vercel.app`). The WebView loads the production
site directly, so it has the same origin as the backend API. Existing session
cookies (`HttpOnly; SameSite=Lax; Secure`), `credentials: 'same-origin'` fetch
calls, and the `/api/events` stream work without CORS or cookie changes. The
app never points to a local development server.

Cleartext HTTP is disabled in three places:

- `server.cleartext: false` and `android.allowMixedContent: false` in
  `capacitor.config.ts`
- `android:usesCleartextTraffic="false"` in `AndroidManifest.xml`
- `android/app/src/main/res/xml/network_security_config.xml`

The app uses the existing Supabase-backed production API. No database, auth
system, backend route, web UI, or Vercel configuration was changed.

## Branding and launch screen

- Name: `Cash App` (`android/app/src/main/res/values/strings.xml`).
- App icon: adaptive icon built from the existing site logo
  (`public/logo.svg`) as vector drawables. Background color is `#00E000`;
  foreground is the white dollar glyph
  (`res/drawable/ic_launcher_foreground.xml`). The project has no legacy PNG
  icons because minimum Android is API 26 (adaptive icons are supported).
- Launch screen: dark `#131315` vector splash with the green rounded logo mark
  and white dollar glyph (`res/drawable/splash.xml`). Android 12+ uses
  `Theme.SplashScreen` in `res/values/styles.xml` with
  `windowSplashScreenBackground` and `windowSplashScreenAnimatedIcon`;
  `@capacitor/splash-screen` is configured in `capacitor.config.ts`.

## Versioning

1. Set the new version in `package.json` (for example `1.0.1`). The Gradle
   build reads `versionName` from `package.json`.
2. Increase `versionCode` by one in `android/app/build.gradle`.
3. Commit and push to `main` (or run the workflow manually). The workflow
   publishes `android-v<version>` with `cash-app-v<version>.apk`.

Android requires every update to use a higher `versionCode`.

## Signing

The release APK is signed with a dedicated RSA 2048-bit PKCS12 keystore stored
only in GitHub Actions repository secrets. Keystore files and passwords are not
in the repository; `.gitignore` excludes `*.jks`, `*.keystore`, and
`key.properties`.

Required repository secrets (`Settings -> Secrets and variables -> Actions`):

| Secret | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64 text of the PKCS12 release keystore |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias (`cash-app-release`) |
| `ANDROID_KEY_PASSWORD` | Key password |

`android/app/build.gradle` reads the keystore from `ANDROID_KEYSTORE_PATH`,
which the workflow writes from `ANDROID_KEYSTORE_BASE64` into the runner's
temporary folder. The workflow checks that all four secrets exist, builds
`assembleRelease`, and verifies the APK with `apksigner verify --print-certs`.

Do not rotate or delete these secrets unless you intend to sign future updates
with a new key. Android only accepts an update when it has the same signing
key as the installed app.

## GitHub Actions workflow

File: `.github/workflows/android-release.yml`

- Runs on pushes to `main` that touch Android, Capacitor, web source, or this
  workflow, and on manual `workflow_dispatch`.
- Steps: sync `package-lock.json` if `package.json` changed -> `npm ci` ->
  `npm run build` -> `npx cap sync android` -> Gradle `assembleRelease` ->
  `apksigner verify` -> SHA-256 checksum -> GitHub Release.
- Uses Gradle 9.8.2 through `gradle/actions/setup-gradle` and Android SDK
  platform 37 / build-tools 37.0.0.
- Creates or updates release `android-v<version>` and attaches
  `cash-app-v<version>.apk` plus its `.sha256` file.
- Uses `GITHUB_TOKEN` with `contents: write`; no personal tokens are stored.

## Install on Android

1. Open the APK download URL on the Android device.
2. When asked, allow the browser or file manager to install unknown apps.
3. Open the downloaded APK and tap **Install**.
4. Open **Cash App** and sign in with an existing account.

If the repository is private, GitHub Release downloads require a signed-in
GitHub account with repository access. To make the release URL public for any
Android user, the repository must be public (or the APK must be shared through
a public host).

## Local build (without secrets)

```sh
npm ci
npm run build
npx cap sync android
cd android
gradle assembleRelease
```

The release build needs Gradle 9.8.2, JDK 21, Android SDK 37, and the keystore
environment variables listed above. To use the Gradle wrapper instead:

```sh
cd android
gradle wrapper --gradle-version 9.8.2
./gradlew assembleRelease
```

Without the signing variables, Gradle produces an unsigned release APK at
`android/app/build/outputs/apk/release/app-release-unsigned.apk`, which cannot
be installed as a release update.
