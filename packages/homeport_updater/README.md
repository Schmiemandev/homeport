# homeport_updater

Updates for Flutter apps outside the Play Store, from your own [homeport](https://github.com/Schmiemandev/homeport) server. Works on Android 8 and newer. On other platforms `check` always returns null.

```dart
final updater = HomeportUpdater.fromEnvironment();
final update = await updater?.check();
if (update != null) {
  updater!.install(update).listen((step) { /* show it */ });
}
```

It also has the release command:

```bash
dart run homeport_updater:release --help
```

See [Adding updates to an app](../../docs/add-an-app.md) for the full guide, and `example/` for a small working app.
