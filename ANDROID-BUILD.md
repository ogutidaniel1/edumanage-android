# EduManage for Android

The Android app is the same EduManage page as the desktop app, packed with Capacitor. It signs in to
https://portal.youthignite.co.ke automatically (nobody types the server address), keeps data on the phone, and backs up
to the cloud whenever the phone is online.

## Get the APK (pick one)

### A. GitHub builds it for you (no installs on your computer)
1. Create a private GitHub repository and upload everything in this folder (keep the `.github` folder).
2. Open the repository, tab **Actions**, choose **Build EduManage Android APK**, press **Run workflow**.
3. After about 5 minutes open the finished run and download **EduManage-debug-apk**. Unzip it to get `app-debug.apk`.

### B. Android Studio
1. Install Android Studio (it includes the Android SDK and Java).
2. Install Node 20 or newer, then in this folder run: `npm install` and `npx cap sync android`.
3. In Android Studio choose **Open**, pick the `android` folder, wait for Gradle, then **Build > Build APK(s)**.

### C. Command line (Android SDK and Java 17 installed)
```
npm install
npx cap sync android
cd android && ./gradlew assembleDebug
```
The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.

## Install on a phone
Copy the APK to the phone, open it, and allow "Install unknown apps" for the app you used to open it. Android 5.1 or newer.

## Publishing on Google Play
Play needs a signed release (AAB). Create a keystore once (`keytool -genkey -v -keystore release.keystore -alias edumanage -keyalg RSA -keysize 2048 -validity 10000`),
keep it safe forever, then add these GitHub secrets so the workflow signs the release: `KEYSTORE_B64` (the keystore, base64),
`KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`. The run then also uploads a signed `.apk` and `.aab`. Raise `versionCode` in
`android/app/build.gradle` for every update you publish.

## Server change needed (already in the backend zip)
The phone calls the API from the address `https://localhost`. The updated cloud backend allows that origin (and the backup headers)
in `src/app.js`. Deploy the new backend before using the app, otherwise sign-in from the phone is refused.

## What works on the phone
Everything in the cloud portal: sign-in and registration, students and admissions, fees and receipts, requisitions, accounting,
procurement, payables, HR and payroll, examination, the lecturer marks workspace (including importing and exporting Excel or CSV),
college transcripts, permissions, reports and audit trail.

- **Offline mode:** "Use this phone only (offline)" on the sign-in screen works without internet. Data stays in the phone and is
  backed up to the cloud automatically when online (Settings > Cloud backup).
- **Printing and PDFs:** there is no printer dialog on Android. Report cards, transcripts, letters and receipts open in a preview
  with **Save as PDF**, which opens the Android share sheet (save to Files or Drive, send on WhatsApp, email, print from there).
  PDFs are made from a picture of the page, so the text in them cannot be selected or searched.
- **Back button:** closes menus and previews, then goes back a page.
- Phone data is private to the app. Uninstalling the app deletes offline data, so connect cloud backup first.

## Changing the app
The page source lives in the desktop project (`edumanage-desktop/page`). After changing it: `node build-page.js` there, copy
`app/index.html` to `source/index.html` here (or run `EDU_FROM_DESKTOP=1 node build-www.js`), then `node build-www.js` and `npx cap sync android`.
The phone-only code (storage, PDF, preview, backup) is `src/mobile-shim.js`.

## Tests
`EDU_TEST_CONNECT=http://localhost:3100 node build-www.js` then `node tests/phone.test.js` runs 20 checks in a phone-sized browser against a
real API started with `CORS_ORIGINS=http://localhost:8100`: storage, sign-in, menu, PDF, preview, saving, backup, restore.
Run `node build-www.js` again afterwards to restore the production page.
