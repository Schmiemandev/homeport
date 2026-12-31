import type { Metadata } from "next";
import { ActionForm } from "@/components/action-form.tsx";
import { requireAdmin } from "@/lib/http.ts";
import { createAppAction } from "../actions.ts";

export const metadata: Metadata = { title: "Add an app" };

export default async function NewAppPage() {
  await requireAdmin();
  return (
    <>
      <h1>Add an app</h1>
      <div className="panel">
        <ActionForm action={createAppAction} button="Add app" look="main">
          <label>
            Name
            <input name="name" maxLength={80} required />
          </label>
          <label>
            Package name
            <span className="hint quiet small">
              The applicationId in android/app/build.gradle.kts, such as com.example.app. It can&apos;t be changed later.
            </span>
            <input name="packageName" className="mono" autoCapitalize="none" spellCheck={false} required />
          </label>
        </ActionForm>
      </div>
    </>
  );
}
