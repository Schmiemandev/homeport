import type { DatabaseSync } from "node:sqlite";

// Google's developer verification: phones will only install and update apps
// that their developer registered, by package name and signing certificate.
// https://developer.android.com/developer-verification/guides/check-registration-status

/** "partly" is for an APK with an old and a new key, of which only one is registered. */
export type RegistrationState = "registered" | "partly" | "other-key" | "not-registered";
export type Registration = { state: RegistrationState; checkedAt: number };

const endpoint = "https://androiddeveloperidstatus.googleapis.com";
const patience = 5000;
export const staleAfter = 24 * 3_600_000;

const answers: Record<string, RegistrationState> = {
  REGISTERED: "registered",
  NOT_REGISTERED: "not-registered",
  REGISTERED_WITH_ANOTHER_CERTIFICATE_FINGERPRINT: "other-key",
};

function googleKey(): string {
  return process.env.HOMEPORT_GOOGLE_API_KEY?.trim() ?? "";
}

/** Without a Google API key homeport never asks Google anything. */
export function canCheckRegistration(): boolean {
  return googleKey() !== "";
}

/** What Google said last time, or null when it was never asked about all [certificates]. */
export function knownRegistration(db: DatabaseSync, packageName: string, certificates: string[]): Registration | null {
  const find = db.prepare(
    "SELECT state, checked_at AS checkedAt FROM registrations WHERE package_name = ? AND certificate = ?",
  );
  const found = certificates.map((certificate) => find.get(packageName, certificate) as Registration | undefined);
  if (found.length === 0 || found.includes(undefined)) return null;
  const all = found as Registration[];
  const states = all.map(({ state }) => state);
  const checkedAt = Math.min(...all.map((one) => one.checkedAt));
  if (states.every((state) => state === "registered")) return { state: "registered", checkedAt };
  if (states.includes("registered")) return { state: "partly", checkedAt };
  return { state: states.includes("other-key") ? "other-key" : "not-registered", checkedAt };
}

/** Asks Google and remembers the answer. Gives a message when that didn't work; never throws. */
export async function checkRegistration(
  db: DatabaseSync,
  packageName: string,
  certificates: string[],
  now = Date.now(),
): Promise<string | null> {
  try {
    const states = await Promise.all(certificates.map((certificate) => ask(packageName, certificate)));
    const save = db.prepare(
      `INSERT INTO registrations (package_name, certificate, state, checked_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (package_name, certificate) DO UPDATE SET state = excluded.state, checked_at = excluded.checked_at`,
    );
    states.forEach((state, i) => save.run(packageName, certificates[i]!, state, now));
    return null;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error("Asking Google about a registration failed:", reason);
    return `Google couldn't be asked: ${reason}`;
  }
}

async function ask(packageName: string, certificate: string): Promise<RegistrationState> {
  const response = await fetch(
    `${endpoint}/v1/packages/${encodeURIComponent(packageName)}/packageRegistrationStatus:check?certificateFingerprint=${certificate}`,
    { headers: { "X-Goog-Api-Key": googleKey() }, signal: AbortSignal.timeout(patience), cache: "no-store" },
  );
  const body = (await response.json().catch(() => null)) as { state?: string; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(body?.error?.message?.slice(0, 300) ?? `it answered ${response.status}.`);
  const state = answers[body?.state ?? ""];
  if (!state) throw new Error("it gave an answer homeport doesn't know.");
  return state;
}

export function registrationWarning(state: RegistrationState): string | null {
  switch (state) {
    case "registered":
      return null;
    case "partly":
      return "Only one of this APK's signing keys is registered with Google. Register the other one too.";
    case "other-key":
      return "This app is registered with Google with another signing key. Phones may refuse this version until its own key is registered too.";
    case "not-registered":
      return "This app isn't registered with Google. Phones that check this will refuse to install and update it.";
  }
}
