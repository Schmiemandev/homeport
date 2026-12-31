# Development

## The server

Needs Node 24 or newer.

```bash
cd server
npm install
npm run admin       # a password for your local copy
npm run dev         # http://localhost:3000
npm test
npm run typecheck
```

| Where | What |
| --- | --- |
| `src/lib/apps.ts` | the rules for apps, releases, keys, tokens and phones |
| `src/lib/admin.ts`, `crypto.ts` | logging in |
| `src/lib/apk.ts`, `apk-signature.ts` | reads the package name and version of an APK, and checks its signatures |
| `src/lib/registration.ts` | asks Google if an app is registered |
| `src/lib/files.ts` | receiving and removing APKs |
| `src/lib/db.ts` | the database and its migrations |
| `src/app/` | the pages and the API |

The rules don't know about Next.js, so they can be tested without it. The data is in `server/data` while you develop.

To change the database, add an entry at the end of `migrations` in `db.ts`. Don't change existing entries, because servers have already run them.

Every admin page and action has to call `requireAdmin` itself. The check in the layout isn't enough to protect a page.

The test APKs are in `test/fixtures`. `make.sh` recreates them with new throwaway keys.

## The Flutter package

```bash
cd packages/homeport_updater
flutter analyze
flutter test
```

The Kotlin part has no automatic tests: installing is Android's work. Try changes with the example app on a phone or emulator:

1. Run the server on your computer and add `dev.schmiemandev.homeport_updater_example`.
2. Make `dev.json`, with a server address the phone can reach (`10.0.2.2` is your computer, seen from an emulator):

   ```json
   {
     "HOMEPORT_SERVER": "http://10.0.2.2:3000",
     "HOMEPORT_KEY": "...",
     "HOMEPORT_INSECURE": "true"
   }
   ```

3. In `example`, build version 1 with `flutter build apk --release --dart-define-from-file=dev.json --build-number 1` and install it. Build version 2 the same way and publish it.
4. Open the app and update.

Also try declining Play Protect, declining Android's question, and updating twice in a row. Android asks for confirmation if the previous update was less than half a minute ago.

To try an update in the background, close the app and run the `jobscheduler` command from [troubleshooting](troubleshooting.md#on-the-phone).

`HOMEPORT_INSECURE` allows a server without HTTPS. Never release an app with it.

## Automatic tests

GitHub runs the tests, builds the Docker image and builds a new app with the package for every push to `main` and every pull request: see `.github/workflows/test.yml`.

## Making a release of homeport

Servers only move to a new version when there is a tag for it, so `main` can hold unfinished work.

1. Describe the changes in `CHANGELOG.md` and in the package's own `CHANGELOG.md`.
2. Put the new version in `server/package.json` (with `npm version <version> --no-git-tag-version`), in the package's `pubspec.yaml` and `android/build.gradle.kts`, and in the `v...` of `README.md`, `docs/server.md` and `docs/add-an-app.md`.
3. Commit, wait until the tests on GitHub pass, and tag that commit:

   ```bash
   git tag v1.1.0
   git push origin v1.1.0
   ```

Never move or reuse a tag. Tags such as `v1.1.0-beta` are skipped by `./homeport update`.
