# The server's API

The Flutter package and the release command use these. Errors are JSON, `{"error": "what is wrong"}`, with a fitting status.

## Is there an update?

```
GET /api/v1/apps/<key>/latest?versionCode=6&sdk=36&device=<uuid>
```

| Parameter | |
| --- | --- |
| `versionCode` | required: the build number of the app that asks |
| `sdk` | the phone's API level; releases that need a newer Android are skipped |
| `device` | a random UUID (lower case) that stays the same on this phone, for the **Phones** list |

`204` means there is nothing newer. `404` means the key isn't known. Otherwise `200`:

```json
{
  "packageName": "com.example.app",
  "versionCode": 7,
  "versionName": "1.2.0",
  "notes": "What is new",
  "sha256": "9f2c...",
  "size": 16612345,
  "publishedAt": "2026-12-28T10:00:00.000Z",
  "path": "/d/<key>/7.apk"
}
```

## Downloading

```
GET /d/<key>/<versionCode>.apk
GET /d/<key>/latest.apk
```

Only published releases. `Range: bytes=<start>-` goes on where an earlier download stopped. `size` and `sha256` from above belong to exactly these bytes: check them.

## Uploading

```
POST /api/v1/releases
Authorization: Bearer hp_...
X-Homeport-Notes: <the notes, UTF-8, in base64>
X-Homeport-Publish: true
```

The body is the APK itself, not a form. Without `X-Homeport-Publish: true` it becomes a draft. It also stays a draft when the token may not publish or when the APK has a new signing key; `status` and `warnings` tell you. The answer is `201` with `id`, `versionCode`, `versionName`, `status`, `warnings`, `sha256` and `size`; `422` when homeport refuses the APK.

```bash
curl --fail-with-body https://updates.example.com/api/v1/releases \
  -H "Authorization: Bearer $HOMEPORT_TOKEN" \
  -H "X-Homeport-Notes: $(printf 'What is new' | base64 -w0)" \
  --data-binary @app-release.apk
```

## Is it running?

`GET /api/health` answers `ok`.
