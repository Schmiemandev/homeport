# Signing keys

Every APK is signed with a key. Android only installs an update that is signed with the same key as the app on the phone.

**If you lose the key, you can never update the app again.** Users would have to remove it, with all its data, and install it anew. So keep the key file and its password in at least two places, such as a password manager and a USB stick. Never put them in git or on the homeport server.

## Making a key

Without a key of your own, Flutter signs with Android's debug key (`~/.android/debug.keystore`). That works, but every computer has another one, Android quietly makes a new one when it is gone, and its password is public. Make your own before the first release if you can:

```bash
keytool -genkeypair -v -keystore ~/keys/my-app.jks -alias upload \
  -keyalg RSA -keysize 4096 -validity 10000
```

Then follow Flutter's guide to [sign the app](https://docs.flutter.dev/deployment/android#sign-the-app): a file `android/key.properties` that git ignores, and a `signingConfigs` block in `android/app/build.gradle.kts`.

## Moving from the debug key to your own key

This works without removing the app, on Android 13 and newer. You give Android proof, signed with the old key, that the new key takes over: the *lineage*. (Tested on Android 16.)

`apksigner` is in `~/Android/Sdk/build-tools/<version>/`.

1. **Make the lineage once**, and keep it with your keys:

   ```bash
   apksigner rotate --out my-app.lineage \
     --old-signer --ks ~/.android/debug.keystore --ks-pass pass:android \
     --new-signer --ks ~/keys/my-app.jks
   ```

2. **Build as usual**, then sign the APK with both keys:

   ```bash
   flutter build apk --release --dart-define-from-file=homeport.json
   apksigner sign \
     --ks ~/.android/debug.keystore --ks-pass pass:android \
     --next-signer --ks ~/keys/my-app.jks \
     --lineage my-app.lineage \
     build/app/outputs/flutter-apk/app-release.apk
   ```

3. **Upload that file:**

   ```bash
   dart run homeport_updater:release \
     --apk build/app/outputs/flutter-apk/app-release.apk --notes "..."
   ```

Do steps 2 and 3 for every release until each phone in homeport's **Phones** list has a version with both keys. From then on, sign with the new key only, as in Flutter's guide.

Keep the old key as well: a phone that comes back after a long time may still need it.
