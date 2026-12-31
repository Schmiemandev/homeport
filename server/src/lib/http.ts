import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ApkError } from "./apk.ts";
import { type App, hasNewKey, publish, type Release, RuleError } from "./apps.ts";
import { sessionValid } from "./admin.ts";
import { db } from "./db.ts";
import { receiveApk } from "./files.ts";
import { canCheckRegistration, checkRegistration, knownRegistration, registrationWarning } from "./registration.ts";

export const sessionCookie = "homeport_session";
/** Stays after logging out: it says that the admin used this browser before. */
export const browserCookie = "homeport_browser";

export function publicUrl(): string {
  return (process.env.HOMEPORT_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export async function isAdmin(): Promise<boolean> {
  return sessionValid(db(), (await cookies()).get(sessionCookie)?.value);
}

/** Every admin page and every admin action starts with this. */
export async function requireAdmin(): Promise<void> {
  if (!(await isAdmin())) redirect("/login");
}

/** Caddy sets this header itself and drops what a visitor sends. */
export async function visitorIp(): Promise<string> {
  return (await headers()).get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "unknown";
}

export function problem(status: number, message: string): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Handles an upload for [app], from the release command or from the web page. */
export async function handleUpload(
  request: Request,
  app: App,
  { canPublish }: { canPublish: boolean },
): Promise<Response> {
  if (!request.body) return problem(400, "Send the APK as the body of the request.");
  const notes = Buffer.from(request.headers.get("x-homeport-notes") ?? "", "base64").toString("utf8");
  if (notes.length > 5000) return problem(422, "The notes can be at most 5000 characters.");
  try {
    let release: Release = await receiveApk(db(), app, request.body, notes);
    if (request.headers.get("x-homeport-publish") === "true") {
      // A leaked token shouldn't be enough to reach phones, and a new key always needs a look.
      const reason = !canPublish
        ? "This upload token can't publish, so this is a draft. Publish it on homeport."
        : hasNewKey(db(), app.id, release.certificates)
          ? "This version has a new signing key, so it is a draft. Publish it on homeport."
          : null;
      if (reason) {
        release = { ...release, warnings: [...release.warnings, reason] };
      } else {
        publish(db(), app.id, release.id);
        release = { ...release, status: "published" };
      }
    }
    if (canCheckRegistration()) {
      // Told right away, but never a reason to refuse: the rules differ per country.
      const { certificates } = release;
      const problem = await checkRegistration(db(), app.packageName, certificates);
      const known = knownRegistration(db(), app.packageName, certificates);
      const warning = problem ?? (known && registrationWarning(known.state));
      if (warning) release = { ...release, warnings: [...release.warnings, warning] };
    }
    const { id, versionCode, versionName, status, warnings, sha256, size } = release;
    return Response.json({ id, versionCode, versionName, status, warnings, sha256, size }, { status: 201 });
  } catch (error) {
    if (error instanceof RuleError || error instanceof ApkError) return problem(422, error.message);
    console.error("Upload failed:", error);
    return problem(500, "The upload failed on the server. Look at its log.");
  }
}
