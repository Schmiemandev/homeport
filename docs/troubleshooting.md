# Troubleshooting

## On the server

### The page doesn't open, or the browser warns about the certificate

Caddy couldn't get a certificate. Check that the DNS record points to this server and that ports 80 and 443 are open, then look at `./homeport logs`.

### "Too many wrong tries"

Wait 15 minutes. If someone else keeps causing it, use a browser you logged in with before. Codes depend on the time, so check that the clocks of your phone and the server are right (`timedatectl` on the server).

### You lost the password or the authenticator

`./homeport admin` on the server makes new ones.

### "port is already allocated"

Something else uses port 80 or 443: see [Another web server](server.md#another-web-server).

### The disk is full

Look in `backups/` and for `data.before-restore-...` folders: each holds all APKs.

## Uploading

### "This upload token isn't valid."

It was removed, or belongs to another app. Make a new one and run the release command with `--save-token`.

### "signed with a different key"

You built it on another computer, or with another key. See [signing keys](signing-keys.md).

### "The signature of this APK is not right"

The file was changed after it was signed. Build it again. If you use other tools on the APK, such as `zipalign`, run them before `apksigner`.

### It stays a draft with `--publish`

The upload token may not publish, or the version has a new signing key. Publish it in the web interface. For a token that may publish, make a new one with **May also publish** ticked.

### "minSdkVersion 24 cannot be smaller than version 26"

Set `minSdk = 26` in `android/app/build.gradle.kts`: see [Add the package](add-an-app.md#2-add-the-package).

### "Build ... is already here."

Raise the number after the `+` in `pubspec.yaml`. A draft you no longer want can be deleted; then its number is free again.

## On the phone

### The app doesn't see the update

Check in this order:

1. Is the release published, not a draft?
2. Is its build number higher than the one on the phone?
3. Does the phone's Android version fit ("Android ... and newer")?
4. Was the version on the phone built with `homeport.json`? Without it, it never looks. If the phone isn't in the **Phones** list, this is the likely reason.
5. Does the app show errors? Give `HomeportUpdater.fromEnvironment` an `onError` and log what it says. "homeport answered 404" means the key is wrong or removed.

### It asks "Update this app?" every time

Android decides that. It's normal when updates follow each other quickly.

### "App scan recommended" (Play Protect)

Google doesn't know the app yet. Choose **Scan app**; that sends the APK to Google.

### It doesn't update while the app is closed

Android decides the moment, so give it a day. Then check that the phone has been on Wi-Fi, that the app was opened once since it was installed, and that its battery setting isn't "Restricted". `adb logcat -s homeport` says why a try didn't work. To try at once (the number is always the same):

```bash
adb shell cmd jobscheduler run -f <package name> 1752132965
```

### The update failed

`UpdateFailed` has a reason, and `details` has Android's own words:

| Reason | What to do |
| --- | --- |
| `download` | Check the connection and try again. |
| `damagedFile` | Try again; it is downloaded anew. |
| `cancelled` | The user said no, or closed Play Protect's window. |
| `blocked` | Play Protect or a rule on the phone stopped it. On Samsung, look at Auto Blocker in the security settings. See also [Google's rules](google-rules.md). |
| `notRegistered` | The app has to be registered with Google: see [Google's rules](google-rules.md). |
| `notVerified` | Android couldn't ask Google about the app. Try again with a good connection. |
| `refused` | Another signing key or an older build. |
| `storage` | Make room on the phone. |

### The app closed and didn't come back

This is normal. Open it again and it has the new version.
