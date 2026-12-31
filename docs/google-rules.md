# Google's rules for apps outside the Play Store

Last checked on 30 December 2026. This is still changing, so look at the linked pages too.

Google is introducing *developer verification*. Certified Android phones, which is nearly all of them, will only install apps that a developer has registered with Google. APKs from your own server count too.

It started on 30 September 2026 for a few app stores in Brazil, Indonesia, Singapore and Thailand. [From January 2027](https://developer.android.com/blog/posts/android-developer-verification-2027.md.txt) it expands to all countries and all ways of installing, over several months. Google hasn't published dates per country.

An installed app keeps working, but [updates to an unregistered app will fail](https://developer.android.com/developer-verification/guides/faq).

## Your options

For up to 50 phones, a [limited distribution account](https://developer.android.com/developer-verification/guides/limited-distribution) is free and doesn't need an ID. Each phone has to be authorised with a link or QR code, and the package name must be one that Android has never seen before.

For more phones you need a full account. That costs $25 and Google checks your ID.

Without an account, someone can still turn on the "advanced flow" on their own phone. They have to enable developer mode, confirm some warnings and wait a day. Installing over ADB also keeps working.

Google registers the package name together with the SHA-256 fingerprint of your signing key. Both are on the app's page in homeport. Switch to [your own key](signing-keys.md) before you register.

Google doesn't say whether a package name that you already shared as an APK still counts as new, or whether it accepts a debug key.

## Let homeport check it

homeport can ask Google whether an app is registered with the key you used. It does this after every upload, and again when you open the app's page and the last answer is more than a day old. You get a warning if something is wrong, but you can still publish.

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/) and enable the **Android Developer ID Status API**.
2. Under **APIs & Services > Credentials**, create an API key and restrict it to that API.
3. Add `HOMEPORT_GOOGLE_API_KEY=...` to `.env` on the server and run `docker compose up -d`.

Google describes the API [here](https://developer.android.com/developer-verification/guides/check-registration-status).

If Android refuses an update because of this rule, the app gets `UpdateFailure.notRegistered`. That works from Android 16 QPR2. Older versions report a different reason.
