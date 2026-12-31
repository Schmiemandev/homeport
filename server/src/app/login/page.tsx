import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form.tsx";
import { isAdmin } from "@/lib/http.ts";
import { logInAction } from "./actions.ts";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage() {
  if (await isAdmin()) redirect("/");
  return (
    <main className="narrow">
      <h1>homeport</h1>
      <div className="panel">
        <ActionForm action={logInAction} button="Log in" look="main">
          <label>
            Password
            <input type="password" name="password" autoComplete="current-password" required />
          </label>
          <label>
            Code from your authenticator app
            <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required />
          </label>
        </ActionForm>
      </div>
    </main>
  );
}
