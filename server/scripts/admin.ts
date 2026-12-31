// Sets the admin's password and authenticator app. Run on the server with
// `./homeport admin`; run it again when you lost either one.
import { createInterface } from "node:readline/promises";
import QRCode from "qrcode";
import { adminExists, minPasswordLength, setAdmin } from "../src/lib/admin.ts";
import { db } from "../src/lib/db.ts";

const lines = createInterface({ input: process.stdin, output: process.stdout });
if (adminExists(db())) {
  const answer = await lines.question("There already is a password. Replace it and the authenticator code? (yes/no) ");
  if (answer.trim().toLowerCase() !== "yes") process.exit(0);
}
const password = await lines.question(`New password (at least ${minPasswordLength} characters, shown while you type): `);
lines.close();
try {
  const { totpSecret } = setAdmin(db(), password);
  const host = new URL(process.env.HOMEPORT_URL ?? "http://localhost").host;
  const uri = `otpauth://totp/${encodeURIComponent(`homeport:${host}`)}?secret=${totpSecret}&issuer=homeport`;
  console.log(await QRCode.toString(uri, { type: "terminal", small: true }));
  console.log(`Scan this with your authenticator app, or type in the key: ${totpSecret}`);
  console.log("Then log in on the web page. This key isn't shown again.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
