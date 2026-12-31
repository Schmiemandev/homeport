import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { appByKey, listReleases } from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { apkPath } from "@/lib/files.ts";
import { problem } from "@/lib/http.ts";

/**
 * Downloads a published APK: /d/<key>/<build>.apk, or /d/<key>/latest.apk.
 * With `Range: bytes=<start>-` it goes on where an earlier download stopped.
 */
export async function GET(request: Request, { params }: RouteContext<"/d/[key]/[file]">): Promise<Response> {
  const { key, file } = await params;
  const app = appByKey(db(), key);
  if (!app) return problem(404, "Not found.");
  const published = listReleases(db(), app.id).filter((release) => release.status === "published");
  const release = published.find((one, index) => file === `${one.versionCode}.apk` || (file === "latest.apk" && index === 0));
  if (!release) return problem(404, "This version isn't available any more.");

  const from = Number(/^bytes=(\d{1,15})-$/.exec(request.headers.get("range") ?? "")?.[1] ?? 0);
  if (from >= release.size) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${release.size}` } });
  }
  const handle = await open(apkPath(release));
  const name = app.name.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "") || "app";
  const body = Readable.toWeb(handle.createReadStream({ start: from })) as ReadableStream;
  return new Response(body, {
    status: from > 0 ? 206 : 200,
    headers: {
      "Accept-Ranges": "bytes",
      ...(from > 0 && { "Content-Range": `bytes ${from}-${release.size - 1}/${release.size}` }),
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Length": String(release.size - from),
      "Content-Disposition": `attachment; filename="${name}-${release.versionCode}.apk"`,
      "Cache-Control": "private, no-store",
    },
  });
}
