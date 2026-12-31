# Security

Found a vulnerability? Please report it privately through the repository's **Security** tab instead of opening an issue.

## Updates

The app only talks to the server over HTTPS and checks the SHA-256 of what it downloads. Android then compares the signature with the installed app. Without your signing key nobody can make an update that phones accept, not even with full access to the server. So don't store that key on the server.

A first install can't be checked this way, because there is no installed app to compare with. There the user trusts your server and the link you sent.

## The install link

The key in the install link is what keeps an app private. It's also built into the app, so anyone with the APK can find it. That's fine for sharing an app with friends or clients, but don't put real secrets in the app. You can replace the key on the app's page.

## Logging in

The web interface asks for a password and a code from an authenticator app. After 5 failed logins an address has to wait 15 minutes. There is also a limit of 100 failed logins for all addresses together. A browser you used in the past year is exempt from that second limit, otherwise a stranger could lock you out.

Passwords, sessions and upload tokens are stored as hashes. The authenticator secret and the app keys aren't, so `./homeport` closes the `data` and `backups` folders to other accounts on the server. Keep copies of your backups private too.

An upload token can add releases to one app. They stay drafts until you publish them, unless you ticked **May also publish** when you made the token. Only do that for a computer you trust.

homeport checks the signatures of every APK and refuses one that isn't signed with the key of the last published release. Before the first release there is nothing to compare with. If a token leaks, remove it on the app's page and look at the drafts before you publish anything.

## What is stored about users

For each phone: a random id, the installed version, the Android version, and when it was first and last seen. You can give a phone a name yourself. homeport doesn't store the phone's model or IP address with it. Let your users know that the app checks in with your server.

If you set `HOMEPORT_GOOGLE_API_KEY`, the server sends the package names and signing fingerprints of your apps to Google. Without it, the server doesn't contact Google.
