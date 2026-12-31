"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/components/action-form.tsx";
import * as apps from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { removeApp, removeDraft } from "@/lib/files.ts";
import { requireAdmin } from "@/lib/http.ts";
import { canCheckRegistration, checkRegistration } from "@/lib/registration.ts";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");
const number = (form: FormData, name: string) => Number(form.get(name));

/** Runs [work] for a logged-in admin and turns a refusal into a message. */
async function change(form: FormData, work: (appId: number) => ActionResult | void | Promise<void>): Promise<ActionResult> {
  await requireAdmin();
  const appId = number(form, "app");
  try {
    const result = (await work(appId)) ?? null;
    revalidatePath(`/apps/${appId}`);
    return result;
  } catch (error) {
    if (error instanceof apps.RuleError) return { error: error.message };
    throw error;
  }
}

export async function createAppAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  let id: number;
  try {
    id = apps.createApp(db(), { name: text(form, "name"), packageName: text(form, "packageName") }).id;
  } catch (error) {
    if (error instanceof apps.RuleError) return { error: error.message };
    throw error;
  }
  redirect(`/apps/${id}`);
}

export async function publishAction(_: ActionResult, form: FormData) {
  return change(form, (app) => apps.publish(db(), app, number(form, "release")));
}

export async function withdrawAction(_: ActionResult, form: FormData) {
  return change(form, (app) => apps.withdraw(db(), app, number(form, "release")));
}

export async function deleteDraftAction(_: ActionResult, form: FormData) {
  return change(form, (app) => removeDraft(db(), app, number(form, "release")));
}

export async function notesAction(_: ActionResult, form: FormData) {
  return change(form, (app) => {
    apps.setNotes(db(), app, number(form, "release"), text(form, "notes").slice(0, 5000));
    return { done: "Saved." };
  });
}

export async function checkRegistrationAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const app = apps.getApp(db(), number(form, "app"));
  const release = app && apps.listReleases(db(), app.id)[0];
  if (!release || !canCheckRegistration()) return { error: "There is nothing to check." };
  const problem = await checkRegistration(db(), app.packageName, release.certificates);
  revalidatePath(`/apps/${app.id}`);
  return problem ? { error: problem } : { done: "Checked." };
}

export async function labelAction(_: ActionResult, form: FormData) {
  return change(form, (app) => apps.labelDevice(db(), app, text(form, "device"), text(form, "label")));
}

export async function removeDeviceAction(_: ActionResult, form: FormData) {
  return change(form, (app) => apps.removeDevice(db(), app, text(form, "device")));
}

export async function createTokenAction(_: ActionResult, form: FormData) {
  return change(form, (app) => ({
    done: "Copy this token now. It isn't shown again.",
    secret: apps.createToken(db(), app, text(form, "name"), { canPublish: form.get("canPublish") === "on" }),
  }));
}

export async function removeTokenAction(_: ActionResult, form: FormData) {
  return change(form, (app) => apps.removeToken(db(), app, number(form, "token")));
}

export async function addKeyAction(_: ActionResult, form: FormData) {
  return change(form, (app) => {
    apps.addKey(db(), app);
    return { done: "The install link has a new key. The old key still works until you remove it." };
  });
}

export async function removeKeyAction(_: ActionResult, form: FormData) {
  return change(form, (app) => apps.removeKey(db(), app, text(form, "key")));
}

export async function deleteAppAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  await requireAdmin();
  const app = apps.getApp(db(), number(form, "app"));
  if (app && text(form, "typed") !== app.packageName) return { error: "Type the package name exactly to delete the app." };
  if (app) await removeApp(db(), app.id);
  redirect("/");
}
