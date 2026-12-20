"use client";

import { useRef, useState, useTransition } from "react";
import { setTodo } from "@/app/todo-actions";
import type { TodoChange } from "@/lib/todo-shared";

const small = "rounded-md border border-line px-2 py-1 text-xs text-ink-2 hover:bg-hover hover:text-ink disabled:opacity-50";
const menu = "absolute left-0 z-10 mt-1 min-w-44 space-y-1 rounded-lg border border-line bg-surface p-2 shadow-lg";

function useTodo(keys: string[], title?: string) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const run = (change: TodoChange, after?: () => void) =>
    start(async () => {
      const r = await setTodo(keys, change, title);
      setError(r.ok ? undefined : r.message);
      if (r.ok) after?.();
    });
  return { pending, error, run };
}

const dayText = (ms: number) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(ms);

/** Done / Snooze / Assign under an open direction. */
export function DirectionActions({ keys, owner, owners, title }: { keys: string[]; owner?: string; owners: string[]; title?: string }) {
  const { pending, error, run } = useTodo(keys, title);
  const snooze = useRef<HTMLDetailsElement>(null);
  const assign = useRef<HTMLDetailsElement>(null);
  const [name, setName] = useState(owner ?? "");
  const close = () => {
    snooze.current?.removeAttribute("open");
    assign.current?.removeAttribute("open");
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        className={small}
        disabled={pending}
        title="Hides it for 3 days. If it's still a problem then, it comes back."
        onClick={() => run({ status: "done", days: 3 })}
      >
        Done
      </button>
      <details ref={snooze} className="relative">
        <summary className={`${small} cursor-pointer list-none`}>Snooze</summary>
        <div className={menu}>
          <button type="button" className={`${small} w-full text-left`} disabled={pending} onClick={() => run({ status: "snoozed", days: 1 }, close)}>
            Until tomorrow
          </button>
          <button type="button" className={`${small} w-full text-left`} disabled={pending} onClick={() => run({ status: "snoozed", days: 7 }, close)}>
            For a week
          </button>
        </div>
      </details>
      <details ref={assign} className="relative">
        <summary className={`${small} cursor-pointer list-none`}>{owner ? `Assigned to ${owner}` : "Assign"}</summary>
        <form
          className={menu}
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) run({ owner: name.trim() }, close);
          }}
        >
          <label className="block text-xs font-medium" htmlFor={`owner-${keys[0]}`}>Who&apos;s on it?</label>
          <input
            id={`owner-${keys[0]}`}
            className="input"
            list="pulse-owners"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            autoComplete="off"
          />
          <datalist id="pulse-owners">
            {owners.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
          <div className="flex gap-1.5 pt-1">
            <button className={small} disabled={pending || !name.trim()}>Save</button>
            {owner && (
              <button type="button" className={small} disabled={pending} onClick={() => run({ owner: null }, () => { setName(""); close(); })}>
                Unassign
              </button>
            )}
          </div>
        </form>
      </details>
      {pending && <span className="text-xs text-ink-2">Saving…</span>}
      {error && <span className="text-xs" style={{ color: "var(--critical)" }}>{error}</span>}
    </div>
  );
}

/** Shown for a done or snoozed direction, with Undo. */
export function HiddenNote({ keys, status, until }: { keys: string[]; status?: string; until?: number }) {
  const { pending, error, run } = useTodo(keys);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-2">
      <span>
        {status === "done" ? "Done" : "Snoozed"}
        {until ? ` · back ${dayText(until)} if it still applies` : ""}
      </span>
      <button type="button" className={small} disabled={pending} onClick={() => run({ status: null })}>
        Undo
      </button>
      {error && <span style={{ color: "var(--critical)" }}>{error}</span>}
    </div>
  );
}
