"use client";

import { type ReactNode, useActionState } from "react";

export type ActionResult = { error?: string; done?: string; secret?: string } | null;
type Action = (previous: ActionResult, form: FormData) => Promise<ActionResult>;

/** A form for a server action, with its error or result under the button. */
export function ActionForm({
  action,
  button,
  fields = {},
  children,
  className = "stack",
  look = "",
  confirm,
}: {
  action: Action;
  button: string;
  fields?: Record<string, string | number>;
  children?: ReactNode;
  className?: string;
  look?: string;
  /** Asked first, for things that can't be undone. */
  confirm?: string;
}) {
  const [result, run, busy] = useActionState(action, null);
  return (
    <form
      action={run}
      className={className}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
      <div>
        <button className={look} disabled={busy}>
          {button}
        </button>
      </div>
      <div role="status">
        {result?.error && <p className="error">{result.error}</p>}
        {result?.done && <p>{result.done}</p>}
        {result?.secret && <code>{result.secret}</code>}
      </div>
    </form>
  );
}
