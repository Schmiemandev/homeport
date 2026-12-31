import Link from "next/link";
import { latestRelease, listApps, listDevices } from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { requireAdmin } from "@/lib/http.ts";

export default async function AppsPage() {
  await requireAdmin();
  const apps = listApps(db()).map((app) => ({
    ...app,
    latest: latestRelease(db(), app.id),
    phones: listDevices(db(), app.id).length,
  }));
  return (
    <>
      <div className="row between">
        <h1>Apps</h1>
        <Link className="button main" href="/apps/new">
          Add an app
        </Link>
      </div>
      <div className="panel">
        {apps.length === 0 ? (
          <p className="quiet" style={{ margin: 0 }}>
            No apps yet. Add one to get its install link and upload token.
          </p>
        ) : (
          <ul className="list" style={{ marginTop: -14 }}>
            {apps.map((app, index) => (
              <li key={app.id} style={index === 0 ? { borderTop: 0 } : undefined}>
                <Link className="whole" href={`/apps/${app.id}`}>
                  <span>
                    <strong>{app.name}</strong>
                    <br />
                    <span className="mono quiet">{app.packageName}</span>
                  </span>
                  <span style={{ textAlign: "right" }}>
                    {app.latest ? `Version ${app.latest.versionName}` : "Nothing published"}
                    <br />
                    <span className="quiet small">{app.phones === 1 ? "1 phone" : `${app.phones} phones`}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
