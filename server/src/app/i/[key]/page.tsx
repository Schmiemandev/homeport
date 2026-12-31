import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { appByKey, latestRelease } from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { androidVersion, formatSize } from "@/lib/format.ts";

type Props = PageProps<"/i/[key]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const name = appByKey(db(), (await params).key)?.name;
  return { title: name && { absolute: `Install ${name}` } };
}

export default async function InstallPage({ params }: Props) {
  const { key } = await params;
  const app = appByKey(db(), key);
  if (!app) notFound();
  const release = latestRelease(db(), app.id);
  return (
    <main className="narrow">
      <h1>{app.name}</h1>
      {release ? (
        <>
          <p className="quiet">
            Version {release.versionName} · {formatSize(release.size)} · {androidVersion(release.minSdk)} and newer
          </p>
          <a className="button main big" href={`/d/${key}/${release.versionCode}.apk`}>
            Download
          </a>
          {release.notes && (
            <div className="panel">
              <h2>What&apos;s new</h2>
              <p className="notes">{release.notes}</p>
            </div>
          )}
          <div className="panel">
            <h2>How to install</h2>
            <ol className="steps">
              <li>Open the file when it has downloaded.</li>
              <li>If your phone asks, allow your browser to install apps, then go back.</li>
              <li>Tap Install. If Google Play Protect offers to scan the app, let it.</li>
            </ol>
          </div>
        </>
      ) : (
        <p className="quiet">There is nothing to download yet.</p>
      )}
    </main>
  );
}
