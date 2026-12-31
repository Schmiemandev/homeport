# homeport

Self-hosted updates for Android apps that aren't in the Play Store.

Upload a new APK to your own server and the app updates itself. Made for Flutter.

- One command tests, builds and uploads a release. By default it stays a draft until you publish it.
- An install link for new users, and updates inside the app after that, also in the background if you want.
- See which version each phone has.
- Refuses APKs that phones couldn't install as an update, like one signed with the wrong key.
- Can check if your app is registered with Google, which Android is starting to require.

<img src="docs/screenshot.png" width="600" alt="The page of an app, with its releases, its registration with Google and the phones that have it">

## Google's new rules

From January 2027, Android starts blocking apps that aren't registered with Google, also when they come from your own server. With a Google API key, homeport checks the registration of your app after every upload and warns you if something is wrong. [Google's rules](docs/google-rules.md) explains what you have to do, and what is free.

## Quick start

Requirements:

- Linux server with Docker Compose
- (Sub)domain pointing to that server
- Authenticator app
- Flutter 3.41+, Android 8+

### 1. Start the server

```bash
git clone --branch v1.0.0 https://github.com/Schmiemandev/homeport.git
cd homeport
./homeport setup
```

This asks for your domain and a password, then shows a QR code for your authenticator app. Scan it right away, it's only shown once.

Ports 80 and 443 already in use? See [Another web server](docs/server.md#another-web-server).

### 2. Add the package

Log in on your domain and add your app. You'll need its key and an upload token.

```yaml
# pubspec.yaml
dependencies:
  homeport_updater:
    git:
      url: https://github.com/Schmiemandev/homeport.git
      path: packages/homeport_updater
      ref: v1.0.0
```

homeport needs Android 8, and new Flutter apps start lower. Set this in `android/app/build.gradle.kts`:

```kotlin
minSdk = 26
```

Create `homeport.json` next to `pubspec.yaml`:

```json
{
  "HOMEPORT_SERVER": "https://updates.example.com",
  "HOMEPORT_KEY": "the key of your app"
}
```

Check for updates when the app opens:

```dart
final updater = HomeportUpdater.fromEnvironment();
final update = await updater?.check();
if (update != null) {
  // Show your own update screen. When the user agrees:
  updater!.install(update).listen((step) { /* show the progress */ });
}
```

### 3. Make a signing key

Do this before your first release. Android only installs updates that are signed with the same key, and without a key of your own Flutter uses a temporary one from your computer. Lose it, and your users have to remove the app to get a new version.

[Signing keys](docs/signing-keys.md) shows how to make one and keep it safe.

### 4. Release

```bash
dart run homeport_updater:release --save-token   # only the first time
dart run homeport_updater:release --notes "First version"
```

The second command runs your tests, builds the APK and uploads it as a draft. Publish it in the web interface, then open the install link on your phone.

More detail: [server](docs/server.md), [app](docs/add-an-app.md).

## How it works

The server is a Next.js app with a SQLite database. It stores the APKs and keeps track of which phone has which version.

The app asks the server for a newer version when it opens. There is no built-in update screen, you make your own. Updating in the background is optional, see [Updating while the app is closed](docs/add-an-app.md#updating-while-the-app-is-closed).

Android checks that an update is signed with the same key as the installed app. Your signing key never goes to the server, so a hacked server can't push a modified app to phones that already have yours.

## Limitations

- Users have to allow your app to install updates once.
- Android sometimes still asks for confirmation, and Play Protect may want to scan a new version.
- The app closes during an update and doesn't reopen.
- Android is starting to require that apps are registered with Google, see [Google's new rules](#googles-new-rules).

## Documentation

- [Setting up the server](docs/server.md)
- [Adding updates to an app](docs/add-an-app.md)
- [Releasing a version](docs/releasing.md)
- [Signing keys](docs/signing-keys.md)
- [Google's rules](docs/google-rules.md)
- [Security](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)
- [HTTP API](docs/api.md), for apps that don't use Flutter
- [Development](docs/development.md)

## License

[MIT](LICENSE)
