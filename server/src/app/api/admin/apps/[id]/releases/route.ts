import { getApp } from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { handleUpload, isAdmin, problem } from "@/lib/http.ts";

/** Uploads a release from the web page, with the login cookie. */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/apps/[id]/releases">): Promise<Response> {
  if (!(await isAdmin())) return problem(401, "Log in again.");
  // Browsers always send this header; another site can't fake it.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return problem(403, "Upload from homeport's own page.");
  const app = getApp(db(), Number((await params).id));
  if (!app) return problem(404, "This app no longer exists.");
  return handleUpload(request, app, { canPublish: true });
}
