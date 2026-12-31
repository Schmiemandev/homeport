import { mkdtempSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, expect, test } from "vitest";
import * as apps from "../src/lib/apps.ts";
import { db } from "../src/lib/db.ts";
import { removeApp, removeDraft } from "../src/lib/files.ts";
import { GET as latest } from "../src/app/api/v1/apps/[key]/latest/route.ts";
import { POST as upload } from "../src/app/api/v1/releases/route.ts";
import { GET as download } from "../src/app/d/[key]/[file]/route.ts";

let app: apps.App;
let key: string;
let token: string;
let folder: string;

beforeEach(() => {
  folder = process.env.HOMEPORT_DATA = mkdtempSync(path.join(tmpdir(), "homeport-"));
  (globalThis as { homeportDb?: unknown }).homeportDb = undefined;
  app = apps.createApp(db(), { name: "Fixture App", packageName: "com.example.fixture" });
  key = apps.listKeys(db(), app.id)[0]!.key;
  token = apps.createToken(db(), app.id, "laptop", { canPublish: true });
});

const bytes = (name: string) => readFile(path.join(import.meta.dirname, "fixtures", `${name}.apk`));

async function send(name: string, { publish = true, notes = "", as = token } = {}) {
  const response = await upload(
    new Request("http://x/api/v1/releases", {
      method: "POST",
      body: new Uint8Array(await bytes(name)),
      headers: {
        authorization: `Bearer ${as}`,
        "x-homeport-publish": String(publish),
        "x-homeport-notes": Buffer.from(notes).toString("base64"),
      },
    }),
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function ask(query: string, withKey = key) {
  const response = await latest(new Request(`http://x/?${query}`), { params: Promise.resolve({ key: withKey }) });
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
}

const get = (file: string, withKey = key, headers: Record<string, string> = {}) =>
  download(new Request("http://x", { headers }), { params: Promise.resolve({ key: withKey, file }) });

test("a published release is offered to older apps only, and downloads whole", async () => {
  expect((await send("v1", { notes: "Çay is ready" })).status).toBe(201);
  expect((await ask("versionCode=1")).status).toBe(204);
  const { body } = await ask("versionCode=0");
  expect(body).toMatchObject({ versionCode: 1, versionName: "1.1.0", notes: "Çay is ready", path: `/d/${key}/1.apk` });
  const file = await get("1.apk");
  expect(Buffer.from(await file.arrayBuffer()).equals(await bytes("v1"))).toBe(true);
  expect(file.headers.get("content-length")).toBe(String(body.size));
});

test("a download can go on where it stopped", async () => {
  await send("v1");
  const whole = await bytes("v1");
  const rest = await get("1.apk", key, { range: "bytes=5000-" });
  expect(rest.status).toBe(206);
  expect(rest.headers.get("content-range")).toBe(`bytes 5000-${whole.length - 1}/${whole.length}`);
  expect(rest.headers.get("content-length")).toBe(String(whole.length - 5000));
  expect(Buffer.from(await rest.arrayBuffer()).equals(whole.subarray(5000))).toBe(true);
  expect((await get("1.apk", key, { range: `bytes=${whole.length}-` })).status).toBe(416);
});

test("a draft is hidden until it is published, and gone when withdrawn", async () => {
  const { body } = await send("v1", { publish: false });
  expect(body.status).toBe("draft");
  expect((await ask("versionCode=0")).status).toBe(204);
  expect((await get("1.apk")).status).toBe(404);
  apps.publish(db(), app.id, body.id as number);
  expect((await ask("versionCode=0")).status).toBe(200);
  apps.withdraw(db(), app.id, body.id as number);
  expect((await ask("versionCode=0")).status).toBe(204);
  expect((await get("latest.apk")).status).toBe(404);
});

test("phones on an Android version that is too old aren't offered it", async () => {
  await send("v1");
  expect((await ask("versionCode=0&sdk=25")).status).toBe(204);
  expect((await ask("versionCode=0&sdk=26")).status).toBe(200);
});

test("an update may move to a new key, but not jump to one", async () => {
  expect((await send("v1")).status).toBe(201);
  expect((await send("v3-new-key")).body.error).toMatch(/different key/);
  // A new key is only published by hand.
  const { status, body } = await send("v2-rotated");
  expect(status).toBe(201);
  expect(body.status).toBe("draft");
  expect(body.warnings).toEqual([expect.stringMatching(/new key/), expect.stringMatching(/new signing key/)]);
  apps.publish(db(), app.id, body.id as number);
  expect((await send("v3-other-key")).body.error).toMatch(/different key/);
  expect((await send("v3-new-key")).status).toBe(201);
});

test("refuses the wrong app, an old build and a build that is there, and keeps nothing", async () => {
  await send("v2-rotated");
  expect((await send("other-package")).body.error).toMatch(/com.example.other/);
  expect((await send("v2-rotated")).body.error).toMatch(/already here/);
  expect((await send("v1")).body.error).toMatch(/older/);
  expect((await send("unsigned")).status).toBe(422);
  expect(await readdir(path.join(folder, "uploads"))).toEqual([]);
  expect(await readdir(path.join(folder, "apks", String(app.id)))).toEqual(["2.apk"]);
});

test("uploads need the app's own token", async () => {
  expect((await send("v1", { as: "hp_wrong" })).status).toBe(401);
  apps.removeToken(db(), app.id, apps.listTokens(db(), app.id)[0]!.id);
  expect((await send("v1")).status).toBe(401);
});

test("a token can only publish when it was made for that", async () => {
  const careful = apps.createToken(db(), app.id, "build server");
  const { status, body } = await send("v1", { as: careful });
  expect(status).toBe(201);
  expect(body.status).toBe("draft");
  expect(body.warnings).toContainEqual(expect.stringMatching(/can't publish/));
  expect((await ask("versionCode=0")).status).toBe(204);
});

test("an old key keeps working until it is removed", async () => {
  await send("v1");
  const newKey = apps.addKey(db(), app.id);
  expect((await ask("versionCode=0", key)).status).toBe(200);
  expect((await ask("versionCode=0", newKey)).status).toBe(200);
  expect(() => apps.removeKey(db(), app.id, newKey)).toThrow();
  apps.removeKey(db(), app.id, key);
  expect((await ask("versionCode=0", key)).status).toBe(404);
  expect((await get("1.apk", key)).status).toBe(404);
});

test("phones that check in are remembered with their newest version", async () => {
  await send("v1");
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  await ask(`versionCode=0&sdk=36&device=${id}`);
  apps.labelDevice(db(), app.id, id, "Her phone");
  await ask(`versionCode=1&sdk=36&device=${id}`);
  await ask("versionCode=1&device=<script>");
  await ask("versionCode=1");
  expect(apps.listDevices(db(), app.id)).toMatchObject([{ deviceId: id, label: "Her phone", versionCode: 1, versionName: "1.1.0", sdk: 36 }]);
});

test("drafts can be deleted with their file, published releases can't", async () => {
  const draft = (await send("v1", { publish: false })).body.id as number;
  await removeDraft(db(), app.id, draft);
  expect(await readdir(path.join(folder, "apks", String(app.id)))).toEqual([]);
  const published = (await send("v1")).body.id as number;
  await expect(removeDraft(db(), app.id, published)).rejects.toThrow(/never published/);
  await removeApp(db(), app.id);
  expect(await readdir(path.join(folder, "apks"))).toEqual([]);
  expect((await ask("versionCode=0")).status).toBe(404);
});

test("package names are checked and unique", () => {
  expect(() => apps.createApp(db(), { name: "x", packageName: "nodots" })).toThrow(/package name/);
  expect(() => apps.createApp(db(), { name: "x", packageName: "com.example.fixture" })).toThrow(/already/);
});
