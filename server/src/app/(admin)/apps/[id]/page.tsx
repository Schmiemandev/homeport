import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { after } from "next/server";
import QRCode from "qrcode";
import { ActionForm } from "@/components/action-form.tsx";
import { CopyButton } from "@/components/copy-button.tsx";
import { UploadForm } from "@/components/upload-form.tsx";
import * as apps from "@/lib/apps.ts";
import { db } from "@/lib/db.ts";
import { androidVersion, formatDate, formatSize } from "@/lib/format.ts";
import { publicUrl, requireAdmin } from "@/lib/http.ts";
import {
  canCheckRegistration,
  checkRegistration,
  knownRegistration,
  registrationWarning,
  staleAfter,
} from "@/lib/registration.ts";
import * as actions from "../actions.ts";

type Props = PageProps<"/apps/[id]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await requireAdmin();
  return { title: apps.getApp(db(), Number((await params).id))?.name };
}

export default async function AppPage({ params }: Props) {
  await requireAdmin();
  const app = apps.getApp(db(), Number((await params).id));
  if (!app) notFound();
  const newest = apps.latestRelease(db(), app.id);
  return (
    <>
      <h1>{app.name}</h1>
      <p className="mono quiet">{app.packageName}</p>
      <section className="panel">
        <h2>New release</h2>
        <p className="quiet">Phones only see it after you publish it.</p>
        <UploadForm appId={app.id} />
      </section>
      <Releases app={app} />
      <GoogleRegistration app={app} />
      <Phones app={app} newest={newest} />
      <InstallLink app={app} published={newest !== undefined} />
      <Tokens app={app} />
      <section className="panel">
        <details>
          <summary>Delete this app</summary>
          <ActionForm action={actions.deleteAppAction} button="Delete app" look="danger" fields={{ app: app.id }}>
            <label>
              Type the package name to confirm
              <span className="hint quiet small">
                This deletes every APK, note and phone in the list. Phones keep the app but get no more updates.
              </span>
              <input name="typed" className="mono" autoComplete="off" />
            </label>
          </ActionForm>
        </details>
      </section>
    </>
  );
}

function Releases({ app }: { app: apps.App }) {
  const releases = apps.listReleases(db(), app.id);
  return (
    <section className="panel">
      <h2>Releases</h2>
      {releases.length === 0 && <p className="quiet">Nothing uploaded yet.</p>}
      <ul className="list">
        {releases.map((release) => {
          const fields = { app: app.id, release: release.id };
          return (
            <li key={release.id}>
              <div className="row between">
                <div className="row">
                  <strong>{release.versionName}</strong>
                  <span className="quiet">build {release.versionCode}</span>
                  <span className={`tag ${release.status}`}>{release.status}</span>
                </div>
                <div className="row">
                  {release.status === "published" ? (
                    <ActionForm
                      action={actions.withdrawAction}
                      button="Withdraw"
                      className=""
                      fields={fields}
                      confirm="Stop offering this version? Phones that already have it keep it."
                    />
                  ) : (
                    <ActionForm
                      action={actions.publishAction}
                      button={release.status === "draft" ? "Publish" : "Publish again"}
                      className=""
                      look={release.status === "draft" ? "main" : ""}
                      fields={fields}
                    />
                  )}
                  {release.publishedAt === null && (
                    <ActionForm
                      action={actions.deleteDraftAction}
                      button="Delete"
                      className=""
                      look="danger"
                      fields={fields}
                      confirm="Delete this draft and its APK?"
                    />
                  )}
                </div>
              </div>
              <div className="quiet small">
                {release.publishedAt
                  ? `Published ${formatDate(release.publishedAt)}`
                  : `Uploaded ${formatDate(release.createdAt)}`}
                {" · "}
                {formatSize(release.size)}
                {" · "}
                {androidVersion(release.minSdk)} and newer
              </div>
              {release.warnings.map((warning) => (
                <p key={warning} className="warning small">
                  {warning}
                </p>
              ))}
              {release.notes && <p className="notes">{release.notes}</p>}
              <details>
                <summary className="small">Edit notes</summary>
                <ActionForm action={actions.notesAction} button="Save notes" fields={fields}>
                  <textarea name="notes" aria-label="What's new" defaultValue={release.notes} maxLength={5000} />
                </ActionForm>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function GoogleRegistration({ app }: { app: apps.App }) {
  const release = apps.listReleases(db(), app.id)[0];
  if (!release) return null;
  const { certificates } = release;
  const known = knownRegistration(db(), app.packageName, certificates);
  const possible = canCheckRegistration();
  // Google's answer changes when the app gets registered, so ask again now and
  // then. After the page is sent: it shouldn't wait for Google.
  if (possible && (!known || Date.now() - known.checkedAt > staleAfter)) {
    after(() => checkRegistration(db(), app.packageName, certificates));
  }
  const warning = known && registrationWarning(known.state);
  return (
    <section className="panel">
      <h2>Registration with Google</h2>
      <p className="quiet">
        Android is starting to refuse apps whose developer hasn&apos;t registered them with Google.{" "}
        <a href="https://developer.android.com/developer-verification">About this rule</a>
      </p>
      {possible ? (
        <>
          {!known && <p>Not checked yet.</p>}
          {known && !warning && <p className="good">Registered, with the signing key of build {release.versionCode}.</p>}
          {warning && <p className="warning">{warning}</p>}
          {known && <p className="quiet small">Google said so on {formatDate(known.checkedAt)}.</p>}
          <ActionForm action={actions.checkRegistrationAction} button="Check now" fields={{ app: app.id }} />
        </>
      ) : (
        <p>
          homeport can check this for you with a free Google API key: set <code>HOMEPORT_GOOGLE_API_KEY</code> on the
          server.
        </p>
      )}
      <details style={{ marginTop: 12 }}>
        <summary className="small">What Google asks for</summary>
        <p className="small" style={{ marginTop: 12 }}>
          Package name: <code>{app.packageName}</code>
        </p>
        {certificates.map((certificate) => (
          <p key={certificate} className="small">
            SHA-256 of the signing key: <code>{certificate.toUpperCase().match(/../g)!.join(":")}</code>
          </p>
        ))}
      </details>
    </section>
  );
}

function Phones({ app, newest }: { app: apps.App; newest: apps.Release | undefined }) {
  const phones = apps.listDevices(db(), app.id);
  return (
    <section className="panel">
      <h2>Phones</h2>
      <p className="quiet">Which version each phone had when it last looked for updates.</p>
      {phones.length > 0 && (
        <div className="scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Phone</th>
                <th>Version</th>
                <th>Last seen</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {phones.map((phone) => {
                const fields = { app: app.id, device: phone.deviceId };
                return (
                  <tr key={phone.deviceId}>
                    <td>
                      <ActionForm action={actions.labelAction} button="Save" className="row" fields={fields}>
                        <input
                          name="label"
                          aria-label="Name of this phone"
                          placeholder={`Phone ${phone.deviceId.slice(0, 4)}`}
                          defaultValue={phone.label}
                          maxLength={80}
                          style={{ width: 160 }}
                        />
                      </ActionForm>
                      {phone.sdk !== null && <span className="quiet small">{androidVersion(phone.sdk)}</span>}
                    </td>
                    <td>
                      {phone.versionName ?? `build ${phone.versionCode}`}
                      {newest && phone.versionCode < newest.versionCode && (
                        <span className="warning small"> behind</span>
                      )}
                    </td>
                    <td className="small">{formatDate(phone.lastSeenAt)}</td>
                    <td>
                      <ActionForm action={actions.removeDeviceAction} button="Forget" className="" fields={fields} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

async function InstallLink({ app, published }: { app: apps.App; published: boolean }) {
  const [current, ...older] = apps.listKeys(db(), app.id);
  const link = `${publicUrl()}/i/${current!.key}`;
  const qr = await QRCode.toString(link, { type: "svg", margin: 0 });
  return (
    <section className="panel">
      <h2>Install link</h2>
      <p className="quiet">For the first install on a phone. Anyone who has this link can download the app.</p>
      {!published && <p className="warning">The page stays empty until you publish a release.</p>}
      <div className="link">
        <div className="qr" role="img" aria-label="QR code of the install link" dangerouslySetInnerHTML={{ __html: qr }} />
        <div>
          <p>
            <a href={link}>
              <code>{link}</code>
            </a>
          </p>
          <div className="row">
            <CopyButton text={link} />
            <CopyButton text={current!.key} label="Copy key for the app" />
          </div>
          <details style={{ marginTop: 16 }}>
            <summary>Replace the key</summary>
            <p style={{ marginTop: 12 }}>
              Phones use the key that was built into their version. Make a new key, publish a release that has it, and
              only remove the old key when every phone has that release. A phone without it gets no more updates.
            </p>
            <ActionForm action={actions.addKeyAction} button="Make a new key" fields={{ app: app.id }} />
          </details>
          {older.map(({ key, createdAt }) => (
            <div key={key} className="row" style={{ marginTop: 12 }}>
              <span className="small">
                Old key <code>{key.slice(0, 6)}…</code> from {formatDate(createdAt)}
              </span>
              <ActionForm
                action={actions.removeKeyAction}
                button="Remove"
                className=""
                look="danger"
                fields={{ app: app.id, key }}
                confirm="Phones whose version still has this key will get no more updates. Remove it?"
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Tokens({ app }: { app: apps.App }) {
  const tokens = apps.listTokens(db(), app.id);
  return (
    <section className="panel">
      <h2>Upload tokens</h2>
      <p className="quiet">For the release command. A token can only upload releases of this app.</p>
      <ActionForm action={actions.createTokenAction} button="Make a token" fields={{ app: app.id }}>
        <label>
          Name
          <input name="name" placeholder="My laptop" maxLength={80} />
        </label>
        <label className="check">
          <input type="checkbox" name="canPublish" />
          May also publish, without you looking at the draft
        </label>
      </ActionForm>
      <ul className="list">
        {tokens.map((token) => (
          <li key={token.id} className="row between">
            <span>
              {token.name}
              {token.canPublish === 1 && <span className="quiet"> · can publish</span>}
              <br />
              <span className="quiet small">
                {token.lastUsedAt ? `Last used ${formatDate(token.lastUsedAt)}` : "Never used"}
              </span>
            </span>
            <ActionForm
              action={actions.removeTokenAction}
              button="Remove"
              className=""
              look="danger"
              fields={{ app: app.id, token: token.id }}
              confirm="Remove this token? Uploads that use it stop working."
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
