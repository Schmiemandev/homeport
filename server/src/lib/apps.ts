import type { DatabaseSync } from "node:sqlite";
import type { ApkInfo } from "./apk.ts";
import { randomSecret, sha256 } from "./crypto.ts";

export type App = { id: number; name: string; packageName: string; createdAt: number };
export type ReleaseStatus = "draft" | "published" | "withdrawn";
export type Release = {
  id: number;
  appId: number;
  versionCode: number;
  versionName: string;
  minSdk: number;
  notes: string;
  sha256: string;
  size: number;
  certificates: string[];
  warnings: string[];
  status: ReleaseStatus;
  createdAt: number;
  publishedAt: number | null;
};
export type Device = {
  deviceId: string;
  label: string;
  versionCode: number;
  versionName: string | null;
  sdk: number | null;
  firstSeenAt: number;
  lastSeenAt: number;
};
export type AppKey = { key: string; createdAt: number };
export type UploadToken = {
  id: number;
  name: string;
  /** 1 or 0, as SQLite has it. Without it an upload stays a draft. */
  canPublish: number;
  createdAt: number;
  lastUsedAt: number | null;
};

/** Something the user asked for isn't possible; the message can be shown. */
export class RuleError extends Error {}

const appColumns = "id, name, package_name AS packageName, created_at AS createdAt";
const releaseColumns = `id, app_id AS appId, version_code AS versionCode, version_name AS versionName,
  min_sdk AS minSdk, notes, sha256, size, certificates, warnings, status,
  created_at AS createdAt, published_at AS publishedAt`;

type ReleaseRow = Omit<Release, "certificates" | "warnings"> & { certificates: string; warnings: string };

function toRelease(row: unknown): Release {
  const release = row as ReleaseRow;
  return {
    ...release,
    certificates: JSON.parse(release.certificates) as string[],
    warnings: JSON.parse(release.warnings) as string[],
  };
}

export function listApps(db: DatabaseSync): App[] {
  return db.prepare(`SELECT ${appColumns} FROM apps ORDER BY name COLLATE NOCASE`).all() as App[];
}

export function getApp(db: DatabaseSync, id: number): App | undefined {
  return db.prepare(`SELECT ${appColumns} FROM apps WHERE id = ?`).get(id) as App | undefined;
}

export function createApp(db: DatabaseSync, input: { name: string; packageName: string }, now = Date.now()): App {
  const name = input.name.trim();
  const packageName = input.packageName.trim();
  if (!name || name.length > 80) throw new RuleError("Give the app a name of at most 80 characters.");
  if (!/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(packageName)) {
    throw new RuleError("That isn't an Android package name. It looks like com.example.app.");
  }
  if (db.prepare("SELECT 1 FROM apps WHERE package_name = ?").get(packageName)) {
    throw new RuleError("There is already an app with this package name.");
  }
  const { lastInsertRowid } = db
    .prepare("INSERT INTO apps (name, package_name, created_at) VALUES (?, ?, ?)")
    .run(name, packageName, now);
  const id = Number(lastInsertRowid);
  addKey(db, id, now);
  return getApp(db, id)!;
}

/** Removes the app and everything the database knows about it. The files are the caller's. */
export function deleteApp(db: DatabaseSync, id: number): void {
  db.prepare("DELETE FROM apps WHERE id = ?").run(id);
}

export function appByKey(db: DatabaseSync, key: string): App | undefined {
  const row = db.prepare("SELECT app_id AS id FROM app_keys WHERE key = ?").get(key) as { id: number } | undefined;
  return row && getApp(db, row.id);
}

/** Newest first: the newest key is the one in the install link. */
export function listKeys(db: DatabaseSync, appId: number): AppKey[] {
  return db
    .prepare("SELECT key, created_at AS createdAt FROM app_keys WHERE app_id = ? ORDER BY created_at DESC, rowid DESC")
    .all(appId) as AppKey[];
}

export function addKey(db: DatabaseSync, appId: number, now = Date.now()): string {
  const key = randomSecret();
  db.prepare("INSERT INTO app_keys (key, app_id, created_at) VALUES (?, ?, ?)").run(key, appId, now);
  return key;
}

export function removeKey(db: DatabaseSync, appId: number, key: string): void {
  if (listKeys(db, appId)[0]?.key === key) throw new RuleError("Make a new key first, then remove this one.");
  db.prepare("DELETE FROM app_keys WHERE app_id = ? AND key = ?").run(appId, key);
}

export function listTokens(db: DatabaseSync, appId: number): UploadToken[] {
  return db
    .prepare(
      `SELECT id, name, can_publish AS canPublish, created_at AS createdAt, last_used_at AS lastUsedAt
       FROM upload_tokens WHERE app_id = ? ORDER BY created_at DESC, id DESC`,
    )
    .all(appId) as UploadToken[];
}

/** The token itself is only returned here: the database keeps a hash. */
export function createToken(
  db: DatabaseSync,
  appId: number,
  name: string,
  { canPublish = false }: { canPublish?: boolean } = {},
  now = Date.now(),
): string {
  const token = `hp_${randomSecret(32)}`;
  db.prepare("INSERT INTO upload_tokens (app_id, name, token_hash, can_publish, created_at) VALUES (?, ?, ?, ?, ?)").run(
    appId,
    name.trim().slice(0, 80) || "Upload token",
    sha256(token),
    canPublish ? 1 : 0,
    now,
  );
  return token;
}

export function removeToken(db: DatabaseSync, appId: number, id: number): void {
  db.prepare("DELETE FROM upload_tokens WHERE app_id = ? AND id = ?").run(appId, id);
}

export function checkToken(
  db: DatabaseSync,
  token: string,
  now = Date.now(),
): { app: App; canPublish: boolean } | undefined {
  const row = db
    .prepare("UPDATE upload_tokens SET last_used_at = ? WHERE token_hash = ? RETURNING app_id AS id, can_publish AS canPublish")
    .get(now, sha256(token)) as { id: number; canPublish: number } | undefined;
  const app = row && getApp(db, row.id);
  return app && { app, canPublish: row.canPublish === 1 };
}

export function listReleases(db: DatabaseSync, appId: number): Release[] {
  return db
    .prepare(`SELECT ${releaseColumns} FROM releases WHERE app_id = ? ORDER BY version_code DESC`)
    .all(appId)
    .map(toRelease);
}

export function getRelease(db: DatabaseSync, appId: number, id: number): Release | undefined {
  const row = db.prepare(`SELECT ${releaseColumns} FROM releases WHERE app_id = ? AND id = ?`).get(appId, id);
  return row && toRelease(row);
}

/** Whether the APK has a signing key that the newest published release doesn't have. */
export function hasNewKey(db: DatabaseSync, appId: number, certificates: string[]): boolean {
  const newest = listReleases(db, appId).find((release) => release.publishedAt !== null);
  return newest !== undefined && certificates.some((certificate) => !newest.certificates.includes(certificate));
}

/** Refuses an APK that phones could not install over the app they have. */
export function checkRelease(db: DatabaseSync, app: App, apk: ApkInfo): void {
  if (apk.packageName !== app.packageName) {
    throw new RuleError(`This APK is ${apk.packageName}, but ${app.name} is ${app.packageName}.`);
  }
  const releases = listReleases(db, app.id);
  if (releases.some((release) => release.versionCode === apk.versionCode)) {
    throw new RuleError(`Build ${apk.versionCode} is already here. Raise the build number (after the + in pubspec.yaml).`);
  }
  const newest = releases.find((release) => release.publishedAt !== null);
  if (newest && apk.versionCode < newest.versionCode) {
    throw new RuleError(
      `Build ${apk.versionCode} is older than build ${newest.versionCode}, which has been published. Android can't go back to an older build.`,
    );
  }
  // After a key change the APK carries the old certificate as well as the new
  // one, so an update always shares at least one with the release before it.
  if (newest && !apk.certificates.some((certificate) => newest.certificates.includes(certificate))) {
    throw new RuleError(
      `This APK is signed with a different key than build ${newest.versionCode}, so phones would refuse it.`,
    );
  }
}

export function addRelease(
  db: DatabaseSync,
  app: App,
  release: { apk: ApkInfo; notes: string; sha256: string; size: number },
  now = Date.now(),
): Release {
  const { apk } = release;
  checkRelease(db, app, apk);
  const warnings: string[] = [];
  if (apk.debugKey) {
    warnings.push("Signed with Android's debug key. Use your own signing key before you share the app widely.");
  }
  if (apk.debuggable) warnings.push("This is a debug build. Build it with --release.");
  if (hasNewKey(db, app.id, apk.certificates)) {
    warnings.push("Also signed with a new key. Only publish it if you are moving the app to another signing key.");
  }
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO releases (app_id, version_code, version_name, min_sdk, notes, sha256, size,
         certificates, warnings, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`,
    )
    .run(
      app.id,
      apk.versionCode,
      apk.versionName,
      apk.minSdk,
      release.notes.trim(),
      release.sha256,
      release.size,
      JSON.stringify(apk.certificates),
      JSON.stringify(warnings),
      now,
    );
  return getRelease(db, app.id, Number(lastInsertRowid))!;
}

export function setNotes(db: DatabaseSync, appId: number, id: number, notes: string): void {
  db.prepare("UPDATE releases SET notes = ? WHERE app_id = ? AND id = ?").run(notes.trim(), appId, id);
}

export function publish(db: DatabaseSync, appId: number, id: number, now = Date.now()): void {
  db.prepare(
    "UPDATE releases SET status = 'published', published_at = coalesce(published_at, ?) WHERE app_id = ? AND id = ?",
  ).run(now, appId, id);
}

/** Phones are no longer offered this release. Phones that have it keep it. */
export function withdraw(db: DatabaseSync, appId: number, id: number): void {
  db.prepare("UPDATE releases SET status = 'withdrawn' WHERE app_id = ? AND id = ? AND status = 'published'").run(appId, id);
}

/** A release that was ever published stays in the list, so its build number isn't used twice. */
export function deleteDraft(db: DatabaseSync, appId: number, id: number): Release {
  const release = getRelease(db, appId, id);
  if (!release) throw new RuleError("This release no longer exists.");
  if (release.publishedAt !== null) throw new RuleError("Only a release that was never published can be deleted.");
  db.prepare("DELETE FROM releases WHERE app_id = ? AND id = ?").run(appId, id);
  return release;
}

/** The newest published release that runs on Android version [sdk], if it is newer than [than]. */
export function latestRelease(
  db: DatabaseSync,
  appId: number,
  { than = 0, sdk = Number.MAX_SAFE_INTEGER }: { than?: number; sdk?: number } = {},
): Release | undefined {
  const row = db
    .prepare(
      `SELECT ${releaseColumns} FROM releases
       WHERE app_id = ? AND status = 'published' AND version_code > ? AND min_sdk <= ?
       ORDER BY version_code DESC LIMIT 1`,
    )
    .get(appId, than, sdk);
  return row && toRelease(row);
}

const maxDevices = 1000;

/** Remembers which version a phone has. Phones are only known by a random id. */
export function checkIn(
  db: DatabaseSync,
  appId: number,
  device: { deviceId: string; versionCode: number; sdk: number | null },
  now = Date.now(),
): void {
  // The limit keeps someone who has the key from filling up the server.
  db.prepare(
    `INSERT INTO devices (app_id, device_id, version_code, sdk, first_seen_at, last_seen_at)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM devices WHERE app_id = ? AND device_id = ?)
        OR (SELECT count(*) FROM devices WHERE app_id = ?) < ${maxDevices}
     ON CONFLICT (app_id, device_id) DO UPDATE SET
       version_code = excluded.version_code, sdk = excluded.sdk, last_seen_at = excluded.last_seen_at`,
  ).run(appId, device.deviceId, device.versionCode, device.sdk, now, now, appId, device.deviceId, appId);
}

export function listDevices(db: DatabaseSync, appId: number): Device[] {
  return db
    .prepare(
      `SELECT device_id AS deviceId, label, d.version_code AS versionCode, r.version_name AS versionName, sdk,
              first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt
       FROM devices d LEFT JOIN releases r ON r.app_id = d.app_id AND r.version_code = d.version_code
       WHERE d.app_id = ? ORDER BY last_seen_at DESC`,
    )
    .all(appId) as Device[];
}

export function labelDevice(db: DatabaseSync, appId: number, deviceId: string, label: string): void {
  db.prepare("UPDATE devices SET label = ? WHERE app_id = ? AND device_id = ?").run(
    label.trim().slice(0, 80),
    appId,
    deviceId,
  );
}

export function removeDevice(db: DatabaseSync, appId: number, deviceId: string): void {
  db.prepare("DELETE FROM devices WHERE app_id = ? AND device_id = ?").run(appId, deviceId);
}
