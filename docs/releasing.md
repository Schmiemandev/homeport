# Releasing a new version

1. Raise `version` in `pubspec.yaml`. In `1.2.0+7`, the part after the `+` is the build number: it has to go up every time, because that is what Android and homeport look at.
2. In the app's folder:

   ```bash
   dart run homeport_updater:release --notes "What is new"
   ```

   This runs the tests, builds the APK and uploads it as a draft.
3. Look at the draft in the web interface and choose **Publish**.

Phones see it the next time the app looks for updates.

## Options

| Option | What it does |
| --- | --- |
| `--notes "..."` | what is new; the app and the install page can show it |
| `--notes-file notes.txt` | the same, from a file |
| `--publish` | publishes right away, if the upload token may do that |
| `--skip-tests` | doesn't run `flutter test` |
| `--apk path/to/app.apk` | uploads this file instead of building one |
| `--save-token` | only stores the upload token on this computer |

On a build server, set the token as `HOMEPORT_TOKEN` instead of using `--save-token`.

You can also build the APK yourself and upload it in the web interface. Build it with the settings, or that version can't find later updates:

```bash
flutter build apk --release --dart-define-from-file=homeport.json
```

## What homeport checks

It checks the signatures in the APK, and refuses a file that was changed after signing. It also refuses an APK that phones couldn't install: another package name, a build number that is already there or older than a published one, or another signing key than the last published release. It warns about debug builds and about Android's debug key.

`--publish` only works with an upload token that you made with **May also publish**. A version with a new signing key always stays a draft, so you can look at it first.

## When a release is bad

Choose **Withdraw**: phones are no longer offered it. Phones that already have it keep it, because Android can't go back to an older version. For those, fix the problem and release it with a higher build number.
