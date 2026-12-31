import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DatabaseSync } from "node:sqlite";
import { readApk } from "./apk.ts";
import { addRelease, type App, checkRelease, deleteApp, deleteDraft, type Release, RuleError } from "./apps.ts";
import { dataDir } from "./db.ts";

const maxApkSize = Number(process.env.HOMEPORT_MAX_APK_MB ?? 500) * 1024 * 1024;

function appFolder(appId: number): string {
  return path.join(dataDir(), "apks", String(appId));
}

export function apkPath(release: Pick<Release, "appId" | "versionCode">): string {
  return path.join(appFolder(release.appId), `${release.versionCode}.apk`);
}

/** Stores an uploaded APK as a draft release. Nothing is kept when it is refused. */
export async function receiveApk(
  db: DatabaseSync,
  app: App,
  body: ReadableStream<Uint8Array>,
  notes: string,
): Promise<Release> {
  const uploads = path.join(dataDir(), "uploads");
  await mkdir(uploads, { recursive: true });
  await removeOldUploads(uploads);
  const file = path.join(uploads, `${randomUUID()}.apk`);
  try {
    const hash = createHash("sha256");
    let size = 0;
    const measure = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > maxApkSize) return done(new RuleError(`This APK is bigger than ${maxApkSize / 1024 / 1024} MB.`));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), measure, createWriteStream(file));
    const apk = await readApk(file);
    checkRelease(db, app, apk);
    await mkdir(appFolder(app.id), { recursive: true });
    // From here on nothing waits, except the rename: the database refuses a
    // build number that is there already, before the file can be replaced.
    const release = addRelease(db, app, { apk, notes, sha256: hash.digest("hex"), size });
    try {
      await rename(file, apkPath(release));
    } catch (error) {
      deleteDraft(db, app.id, release.id);
      throw error;
    }
    return release;
  } finally {
    await rm(file, { force: true });
  }
}

/** Uploads that were cut off by a restart. */
async function removeOldUploads(folder: string): Promise<void> {
  for (const name of await readdir(folder)) {
    const file = path.join(folder, name);
    const info = await stat(file).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 24 * 3_600_000) await rm(file, { force: true });
  }
}

export async function removeDraft(db: DatabaseSync, appId: number, id: number): Promise<void> {
  await rm(apkPath(deleteDraft(db, appId, id)), { force: true });
}

export async function removeApp(db: DatabaseSync, appId: number): Promise<void> {
  deleteApp(db, appId);
  await rm(appFolder(appId), { recursive: true, force: true });
}
