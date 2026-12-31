# Adding updates to an app

This is for Flutter apps on Android 8 or newer.

## 1. Add the app to homeport

Log in and choose **Add an app**. The package name is the `applicationId` in `android/app/build.gradle.kts`.

You need two things from the app's page: the key (**Install link > Copy key for the app**) and an upload token (**Upload tokens > Make a token**). The token is only shown once. Uploads with it stay drafts until you publish them, unless you tick **May also publish**.

## 2. Add the package

In the app's `pubspec.yaml`:

```yaml
dependencies:
  homeport_updater:
    git:
      url: https://github.com/Schmiemandev/homeport.git
      path: packages/homeport_updater
      ref: v1.0.0
```

The Android permissions come with the package.

homeport needs Android 8. New Flutter apps start at an older version, and then the build stops with "minSdkVersion 24 cannot be smaller than version 26". Change this line in `android/app/build.gradle.kts`:

```kotlin
minSdk = 26 // was flutter.minSdkVersion
```

## 3. Add homeport.json

Next to `pubspec.yaml`:

```json
{
  "HOMEPORT_SERVER": "https://updates.example.com",
  "HOMEPORT_KEY": "the key you copied"
}
```

The release command builds these into the app. Whoever has the key can download the app, so only commit this file in a private repository.

Then store the upload token on your computer. It goes into `~/.config/homeport/tokens.json`, never into the project:

```bash
dart run homeport_updater:release --save-token
```

## 4. Show updates in the app

```dart
import 'package:homeport_updater/homeport_updater.dart';

final updater = HomeportUpdater.fromEnvironment();

// When the app opens:
final update = await updater?.check();
if (update != null) {
  // Show update.versionName and update.notes, with a button.
}
```

`fromEnvironment` gives null in a normal `flutter run`, so the app doesn't look for updates while you work on it. `check` gives null when there is nothing new and when there is no internet. It never throws.

When the user taps the button:

```dart
if (!await updater.canInstall()) {
  // Explain first that Android needs its OK once. Then:
  await updater.openInstallSettings();
  return; // Let the user tap the button again afterwards.
}

updater.install(update).listen((step) {
  switch (step) {
    case Downloading(:final progress):  // 0 to 1
    case Installing():                  // the app closes any moment now
    case WaitingForConfirmation():      // Android asks the user
    case UpdateFailed(:final reason):   // the app goes on as it was
  }
});
```

Android closes the app without warning, so save the user's work before you call `install`, and tell them they'll have to open the app again. After they confirm, it can take a while before anything happens. Don't start a second install in that time.

If an update fails, let the user try again. The download is kept, so the second try is quick. The same goes for a download you stop by cancelling the subscription: it continues where it was.

There's a complete example in `packages/homeport_updater/example`.

### Updating while the app is closed

This is optional. Call it every time the app opens:

```dart
await updater?.updateInBackground(installByItself: true);
```

Android then checks for an update about every 6 hours while the phone is on Wi-Fi. With `installByItself: true` the update is also installed, as long as the app isn't on screen or playing audio. This needs Android 12, and the user must have allowed installs (`canInstall`). In all other cases the user gets a notification.

Use `every` to change the interval (15 minutes is Android's minimum), `onlyOnWifi: false` to allow mobile data, and `notification` for your own texts. On Android 13 and newer you have to ask before you can show notifications, with `updater.askForNotifications()`.

Some things to keep in mind:

- An update can close the app while it's in the background. Save what the user typed when they leave the app, or use `installByItself: false`.
- If Google hasn't seen a version before, Play Protect may show an "App scan recommended" window, even when nobody has the app open. If the user declines, homeport leaves a notification and doesn't retry that version in the background.
- Android decides when the check really runs. Samsung and Xiaomi in particular limit apps that aren't opened often, and nothing runs after a force stop. Keep calling `check` when the app opens.
- Background checks continue in later versions of your app, until you call `HomeportUpdater.stopUpdatingInBackground()`.
- If you replace the app's key, a phone only uses the new one in the background after the app has been opened. Keep the old key for a while.

## 5. Get the first version on the phone

Make your own [signing key](signing-keys.md) first. Changing it later is possible, but a lot more work.

A version without this package can't update itself. [Release](releasing.md) a version that has it, and install that one by hand: open the install link on the phone or scan the QR code.

If the app is already on the phone, install the new version over it. Uninstalling first would delete the app's data. Both versions have to be signed with the same key, see [signing keys](signing-keys.md).
