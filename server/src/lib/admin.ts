import type { DatabaseSync } from "node:sqlite";
import { hashPassword, matchTotp, passwordMatches, randomSecret, sha256, toBase32 } from "./crypto.ts";
import { randomBytes } from "node:crypto";

export const sessionDays = 14;
export const knownBrowserDays = 365;
export const minPasswordLength = 10;

const window = 15 * 60_000;
const maxFailuresEach = 5;
const maxFailures = 100;

function setting(db: DatabaseSync, name: string): string | undefined {
  return (db.prepare("SELECT value FROM settings WHERE name = ?").get(name) as { value: string } | undefined)?.value;
}

function saveSetting(db: DatabaseSync, name: string, value: string): void {
  db.prepare(
    "INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value",
  ).run(name, value);
}

export function adminExists(db: DatabaseSync): boolean {
  return setting(db, "password") !== undefined;
}

/** Sets a new password and a new authenticator secret, and logs everyone out. */
export function setAdmin(db: DatabaseSync, password: string): { totpSecret: string } {
  if (password.length < minPasswordLength) {
    throw new Error(`Use at least ${minPasswordLength} characters.`);
  }
  const totpSecret = toBase32(randomBytes(20));
  saveSetting(db, "password", hashPassword(password));
  saveSetting(db, "totp_secret", totpSecret);
  saveSetting(db, "totp_last_step", "0");
  db.exec("DELETE FROM sessions; DELETE FROM login_failures; DELETE FROM known_browsers;");
  return { totpSecret };
}

export type LoginResult = { ok: true; token: string; browser: string } | { ok: false; reason: "wrong" | "wait" | "not-set-up" };

/**
 * [browser] is the token an earlier login gave this browser. Wrong tries from
 * everywhere together also have a limit, and without this token strangers could
 * use that to keep the admin out. A known browser only has a limit of its own.
 */
export function logIn(
  db: DatabaseSync,
  { password, code, ip, browser }: { password: string; code: string; ip: string; browser?: string },
  now = Date.now(),
): LoginResult {
  const hash = setting(db, "password");
  const secret = setting(db, "totp_secret");
  if (!hash || !secret) return { ok: false, reason: "not-set-up" };

  db.prepare("DELETE FROM login_failures WHERE at < ?").run(now - window);
  const known = browserKnown(db, browser, now);
  const from = known ? `browser:${sha256(browser!)}` : ip;
  const { mine, all } = db
    .prepare("SELECT count(*) AS 'all', coalesce(sum(ip = ?), 0) AS mine FROM login_failures")
    .get(from) as { mine: number; all: number };
  if (mine >= maxFailuresEach || (!known && all >= maxFailures)) return { ok: false, reason: "wait" };

  // Both are always checked, and the answer never says which one was wrong.
  const passwordOk = password.length <= 200 && passwordMatches(password, hash);
  const step = matchTotp(secret, code.replaceAll(" ", ""), Number(setting(db, "totp_last_step") ?? 0), now);
  if (!passwordOk || step === null) {
    db.prepare("INSERT INTO login_failures (ip, at) VALUES (?, ?)").run(from, now);
    return { ok: false, reason: "wrong" };
  }

  saveSetting(db, "totp_last_step", String(step));
  db.prepare("DELETE FROM login_failures WHERE ip = ?").run(from);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  const token = randomSecret(32);
  db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)").run(
    sha256(token),
    now + sessionDays * 86_400_000,
  );
  // A new one each time, so a copied token stops working at the next login.
  if (known) db.prepare("DELETE FROM known_browsers WHERE token_hash = ?").run(sha256(browser!));
  db.prepare("DELETE FROM known_browsers WHERE expires_at < ?").run(now);
  const newBrowser = randomSecret(32);
  db.prepare("INSERT INTO known_browsers (token_hash, expires_at) VALUES (?, ?)").run(
    sha256(newBrowser),
    now + knownBrowserDays * 86_400_000,
  );
  return { ok: true, token, browser: newBrowser };
}

function browserKnown(db: DatabaseSync, token: string | undefined, now: number): boolean {
  if (!token) return false;
  return (
    db.prepare("SELECT 1 FROM known_browsers WHERE token_hash = ? AND expires_at > ?").get(sha256(token), now) !== undefined
  );
}

export function sessionValid(db: DatabaseSync, token: string | undefined, now = Date.now()): boolean {
  if (!token) return false;
  return db.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?").get(sha256(token), now) !== undefined;
}

export function logOut(db: DatabaseSync, token: string | undefined): void {
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}
