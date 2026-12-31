import { beforeEach, expect, test } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { logIn, logOut, sessionValid, setAdmin } from "../src/lib/admin.ts";
import { matchTotp, toBase32, totpCode } from "../src/lib/crypto.ts";
import { openDatabase } from "../src/lib/db.ts";

const password = "a long enough password";
const now = 1_800_000_000_000;
let db: DatabaseSync;
let secret: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  secret = setAdmin(db, password).totpSecret;
});

const code = (at = now) => totpCode(secret, Math.floor(at / 30_000));

test("codes match the examples of RFC 6238", () => {
  const rfc = toBase32(Buffer.from("12345678901234567890"));
  expect(totpCode(rfc, Math.floor(59 / 30))).toBe("287082");
  expect(totpCode(rfc, Math.floor(1111111109 / 30))).toBe("081804");
  expect(totpCode(rfc, Math.floor(20000000000 / 30))).toBe("353130");
});

test("a code may be one step off, not more", () => {
  expect(matchTotp(secret, code(now - 30_000), 0, now)).not.toBeNull();
  expect(matchTotp(secret, code(now - 90_000), 0, now)).toBeNull();
  expect(matchTotp(secret, "12345", 0, now)).toBeNull();
});

test("logging in gives a session that ends", () => {
  const result = logIn(db, { password, code: code(), ip: "1" }, now);
  if (!result.ok) throw new Error(result.reason);
  expect(sessionValid(db, result.token, now)).toBe(true);
  expect(sessionValid(db, result.token, now + 15 * 86_400_000)).toBe(false);
  expect(sessionValid(db, "something else", now)).toBe(false);
  logOut(db, result.token);
  expect(sessionValid(db, result.token, now)).toBe(false);
});

test("both the password and the code are needed", () => {
  expect(logIn(db, { password: "wrong", code: code(), ip: "1" }, now)).toEqual({ ok: false, reason: "wrong" });
  expect(logIn(db, { password, code: "000000", ip: "1" }, now)).toEqual({ ok: false, reason: "wrong" });
});

test("a code can't be used twice", () => {
  expect(logIn(db, { password, code: code(), ip: "1" }, now).ok).toBe(true);
  expect(logIn(db, { password, code: code(), ip: "1" }, now).ok).toBe(false);
});

test("five wrong tries block that address for a while, not others", () => {
  for (let i = 0; i < 5; i++) logIn(db, { password: "wrong", code: "000000", ip: "1" }, now);
  expect(logIn(db, { password, code: code(), ip: "1" }, now)).toEqual({ ok: false, reason: "wait" });
  expect(logIn(db, { password, code: code(), ip: "2" }, now).ok).toBe(true);
  const later = now + 16 * 60_000;
  expect(logIn(db, { password, code: code(later), ip: "1" }, later).ok).toBe(true);
});

test("strangers can't keep the admin out of a browser that logged in before", () => {
  const first = logIn(db, { password, code: code(), ip: "home" }, now);
  if (!first.ok) throw new Error(first.reason);
  const later = now + 60_000;
  for (let i = 0; i < 100; i++) {
    db.prepare("INSERT INTO login_failures (ip, at) VALUES (?, ?)").run(`stranger ${i}`, later);
  }
  const good = { password, code: code(later), ip: "home" };
  expect(logIn(db, good, later)).toEqual({ ok: false, reason: "wait" });
  expect(logIn(db, { ...good, browser: "made up" }, later)).toEqual({ ok: false, reason: "wait" });
  expect(logIn(db, { ...good, browser: first.browser }, later).ok).toBe(true);
  // Each login gives a new token; the old one is no longer known.
  const again = now + 120_000;
  expect(logIn(db, { password, code: code(again), ip: "home", browser: first.browser }, again).ok).toBe(false);
});

test("a known browser has a limit of its own", () => {
  const first = logIn(db, { password, code: code(), ip: "1" }, now);
  if (!first.ok) throw new Error(first.reason);
  const { browser } = first;
  const later = now + 60_000;
  for (let i = 0; i < 5; i++) logIn(db, { password: "wrong", code: "000000", ip: `${i}`, browser }, later);
  expect(logIn(db, { password, code: code(later), ip: "9", browser }, later)).toEqual({ ok: false, reason: "wait" });
});

test("a new password logs everyone out; a short one is refused", () => {
  const result = logIn(db, { password, code: code(), ip: "1" }, now);
  setAdmin(db, "another long password");
  expect(sessionValid(db, result.ok ? result.token : "", now)).toBe(false);
  expect(() => setAdmin(db, "short")).toThrow(/10/);
});
