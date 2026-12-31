import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as apps from "../src/lib/apps.ts";
import { db } from "../src/lib/db.ts";
import { checkRegistration, knownRegistration } from "../src/lib/registration.ts";
import { POST as upload } from "../src/app/api/v1/releases/route.ts";

const google = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
const says = (state: string) => async () => Response.json({ name: "x", state });
let app: apps.App;

beforeEach(() => {
  process.env.HOMEPORT_DATA = mkdtempSync(path.join(tmpdir(), "homeport-"));
  (globalThis as { homeportDb?: unknown }).homeportDb = undefined;
  app = apps.createApp(db(), { name: "Fixture App", packageName: "com.example.fixture" });
  vi.stubEnv("HOMEPORT_GOOGLE_API_KEY", "google-key");
  vi.stubGlobal("fetch", google);
  vi.spyOn(console, "error").mockImplementation(() => {});
  google.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function send(name: string) {
  const response = await upload(
    new Request("http://x/api/v1/releases", {
      method: "POST",
      body: new Uint8Array(await readFile(path.join(import.meta.dirname, "fixtures", `${name}.apk`))),
      headers: { authorization: `Bearer ${apps.createToken(db(), app.id, "laptop")}` },
    }),
  );
  return { status: response.status, body: (await response.json()) as { warnings: string[] } };
}

test("an upload asks Google about the package and its key, and passes a warning on", async () => {
  google.mockImplementation(says("NOT_REGISTERED"));
  const { status, body } = await send("v1");
  expect(status).toBe(201);
  expect(body.warnings.join()).toMatch(/isn't registered with Google/);
  const [url, options] = google.mock.calls[0]!;
  const [certificate] = apps.listReleases(db(), app.id)[0]!.certificates;
  expect(url).toBe(
    `https://androiddeveloperidstatus.googleapis.com/v1/packages/com.example.fixture/packageRegistrationStatus:check?certificateFingerprint=${certificate}`,
  );
  expect(options.headers).toEqual({ "X-Goog-Api-Key": "google-key" });
});

test("a registered app gives no warning about it", async () => {
  google.mockImplementation(says("REGISTERED"));
  expect((await send("v1")).body.warnings.join()).not.toMatch(/Google/);
});

test("without an API key Google is never asked", async () => {
  vi.stubEnv("HOMEPORT_GOOGLE_API_KEY", "");
  expect((await send("v1")).status).toBe(201);
  expect(google).not.toHaveBeenCalled();
});

test("an upload still works when Google doesn't", async () => {
  google.mockImplementation(async () => Response.json({ error: { message: "API key not valid." } }, { status: 400 }));
  const { status, body } = await send("v1");
  expect(status).toBe(201);
  expect(body.warnings.join()).toMatch(/couldn't be asked: API key not valid/);
  google.mockRejectedValue(new TypeError("fetch failed"));
  expect(await checkRegistration(db(), "com.example.a", ["aa"])).toMatch(/fetch failed/);
  google.mockImplementation(says("SOMETHING_NEW"));
  expect(await checkRegistration(db(), "com.example.a", ["aa"])).toMatch(/doesn't know/);
  expect(knownRegistration(db(), "com.example.a", ["aa"])).toBeNull();
});

test("with two keys both have to be registered", async () => {
  google.mockImplementation((url) => says(url.endsWith("=aa") ? "REGISTERED" : "REGISTERED_WITH_ANOTHER_CERTIFICATE_FINGERPRINT")());
  await checkRegistration(db(), "com.example.a", ["aa", "bb"], 5);
  expect(knownRegistration(db(), "com.example.a", ["aa", "bb"])).toEqual({ state: "partly", checkedAt: 5 });
  expect(knownRegistration(db(), "com.example.a", ["aa"])?.state).toBe("registered");
  expect(knownRegistration(db(), "com.example.a", ["bb"])?.state).toBe("other-key");
  expect(knownRegistration(db(), "com.example.a", ["aa", "cc"])).toBeNull();
});
