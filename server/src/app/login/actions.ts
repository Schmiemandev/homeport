"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/components/action-form.tsx";
import { knownBrowserDays, logIn, logOut, sessionDays } from "@/lib/admin.ts";
import { db } from "@/lib/db.ts";
import { browserCookie, publicUrl, sessionCookie, visitorIp } from "@/lib/http.ts";

const messages = {
  wrong: "The password or the code is wrong.",
  wait: "Too many wrong tries. Wait 15 minutes and try again.",
  "not-set-up": "There is no password yet. Run ./homeport admin on the server.",
};

export async function logInAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const jar = await cookies();
  const result = logIn(db(), {
    password: String(form.get("password") ?? ""),
    code: String(form.get("code") ?? ""),
    ip: await visitorIp(),
    browser: jar.get(browserCookie)?.value,
  });
  if (!result.ok) return { error: messages[result.reason] };
  const options = { httpOnly: true, secure: publicUrl().startsWith("https:"), sameSite: "strict", path: "/" } as const;
  jar.set(sessionCookie, result.token, { ...options, maxAge: sessionDays * 86_400 });
  jar.set(browserCookie, result.browser, { ...options, maxAge: knownBrowserDays * 86_400 });
  redirect("/");
}

export async function logOutAction(): Promise<void> {
  const jar = await cookies();
  logOut(db(), jar.get(sessionCookie)?.value);
  jar.delete(sessionCookie);
  redirect("/login");
}
