"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { setLaunched, setUpdateSent } from "@/app/today-actions";
import { WhatsAppIcon } from "./BumpPanel";

function useAction() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const run = (f: () => Promise<{ ok: boolean; message?: string }>, after?: () => void) =>
    start(async () => {
      const r = await f();
      setError(r.ok ? undefined : r.message);
      if (r.ok) after?.();
    });
  return { pending, error, run };
}

/** Friday launches: "Mark launched", or "Launched · Undo" once done this week. */
export function LaunchToggle({ slug, launched }: { slug: string; launched: boolean }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex items-center gap-2">
      {launched ? (
        <button type="button" className="btn text-ink-2" disabled={pending} onClick={() => run(() => setLaunched(slug, false))} title="Take it back">
          Undo
        </button>
      ) : (
        <button type="button" className="btn" disabled={pending} onClick={() => run(() => setLaunched(slug, true))}>
          Mark launched
        </button>
      )}
      {error && <span className="text-xs text-bad-text">{error}</span>}
    </span>
  );
}

/**
 * A client's "we're on it" update: edit it, send it on WhatsApp (which marks it sent) or copy
 * it and mark it sent.
 */
export function UpdatePanel({ slug, message, phone, sentToday }: { slug: string; message: string; phone: string | null; sentToday: boolean }) {
  const [text, setText] = useState(message);
  const [base, setBase] = useState(message);
  if (message !== base) {
    setBase(message);
    if (text === base) setText(message);
  }
  const [copied, setCopied] = useState(false);
  const { pending, error, run } = useAction();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // the textarea is still there to copy by hand
    }
  };
  return (
    <div className="space-y-2.5">
      <label htmlFor={`update-${slug}`} className="sr-only">Update for the client</label>
      <textarea id={`update-${slug}`} value={text} onChange={(e) => setText(e.target.value)} rows={10} className="input resize-y font-[inherit] leading-relaxed" />
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-primary"
          onClick={() => !sentToday && run(() => setUpdateSent(slug, true))}
        >
          <WhatsAppIcon /> {phone ? "Send on WhatsApp" : "Open WhatsApp"}
        </a>
        <button type="button" className="btn" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
        {sentToday ? (
          <button type="button" className="btn text-ink-2" disabled={pending} onClick={() => run(() => setUpdateSent(slug, false))}>
            Sent today · Undo
          </button>
        ) : (
          <button type="button" className="btn" disabled={pending} onClick={() => run(() => setUpdateSent(slug, true))}>
            Mark as sent
          </button>
        )}
        {text !== message && (
          <button type="button" className="btn" onClick={() => setText(message)}>
            Reset
          </button>
        )}
      </div>
      {!phone && (
        <p className="text-xs text-ink-2">
          Add their WhatsApp number in <Link href={`/settings/clients/${slug}`} className="underline underline-offset-2">Settings</Link> to open
          their chat straight away.
        </p>
      )}
      {error && <p className="text-xs text-bad-text">{error}</p>}
    </div>
  );
}
