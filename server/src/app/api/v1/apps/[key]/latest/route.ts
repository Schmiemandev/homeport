import { appByKey, checkIn, latestRelease } from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { problem } from "@/lib/http.ts";

/** Asked by an app: is there something newer than what I am? */
export async function GET(request: Request, { params }: RouteContext<"/api/v1/apps/[key]/latest">): Promise<Response> {
  const { key } = await params;
  const app = appByKey(db(), key);
  if (!app) return problem(404, "Unknown app.");

  const query = new URL(request.url).searchParams;
  const versionCode = wholeNumber(query.get("versionCode"));
  const sdk = wholeNumber(query.get("sdk"));
  const deviceId = query.get("device");
  if (versionCode === null) return problem(400, "versionCode is missing.");
  if (deviceId && /^[0-9a-f-]{36}$/.test(deviceId)) checkIn(db(), app.id, { deviceId, versionCode, sdk });

  const release = latestRelease(db(), app.id, { than: versionCode, sdk: sdk ?? undefined });
  const headers = { "Cache-Control": "no-store" };
  if (!release) return new Response(null, { status: 204, headers });
  return Response.json(
    {
      packageName: app.packageName,
      versionCode: release.versionCode,
      versionName: release.versionName,
      notes: release.notes,
      sha256: release.sha256,
      size: release.size,
      publishedAt: new Date(release.publishedAt!).toISOString(),
      path: `/d/${key}/${release.versionCode}.apk`,
    },
    { headers },
  );
}

function wholeNumber(text: string | null): number | null {
  return text && /^\d{1,10}$/.test(text) ? Number(text) : null;
}
