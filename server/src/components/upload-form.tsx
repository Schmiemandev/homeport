"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

/** Sends an APK as a draft, with a progress bar (fetch can't show one). */
export function UploadForm({ appId }: { appId: number }) {
  const router = useRouter();
  const [sent, setSent] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const notes = new TextEncoder().encode(String(data.get("notes")));
    const request = new XMLHttpRequest();
    request.open("POST", `/api/admin/apps/${appId}/releases`);
    request.setRequestHeader("X-Homeport-Notes", btoa(String.fromCharCode(...notes)));
    request.upload.onprogress = (progress) => setSent(progress.loaded / progress.total);
    request.onloadend = () => {
      setSent(null);
      let answer: { error?: string; versionName?: string; versionCode?: number } = {};
      try {
        answer = JSON.parse(request.responseText);
      } catch {
        answer = { error: "The upload didn't arrive. Check your connection and try again." };
      }
      if (answer.error) return setMessage({ text: answer.error, bad: true });
      form.reset();
      setMessage({ text: `Version ${answer.versionName} (build ${answer.versionCode}) is here as a draft.`, bad: false });
      router.refresh();
    };
    setMessage(null);
    setSent(0);
    request.send(data.get("apk") as File);
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        APK file
        <input type="file" name="apk" accept=".apk,application/vnd.android.package-archive" required />
      </label>
      <label>
        What&apos;s new
        <textarea name="notes" maxLength={5000} />
      </label>
      <div>
        <button className="main" disabled={sent !== null}>
          Upload as draft
        </button>
      </div>
      <div role="status">
        {sent !== null && <progress value={sent} aria-label="Uploading" />}
        {message && <p className={message.bad ? "error" : ""}>{message.text}</p>}
      </div>
    </form>
  );
}
