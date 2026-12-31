import { checkToken } from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { handleUpload, problem } from "@/lib/http.ts";

/** Uploads a release with an upload token (used by the release command). */
export async function POST(request: Request): Promise<Response> {
  const token = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const access = token && checkToken(db(), token);
  if (!access) return problem(401, "This upload token isn't valid.");
  return handleUpload(request, access.app, access);
}
