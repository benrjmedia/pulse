"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { newReportLink } from "@/app/bump-actions";

/**
 * The ready-to-send nudge for a client: edit it, then open it in WhatsApp (straight into the
 * client's chat when their number is saved) or copy it. The link goes to the client's own report.
 */
export function BumpPanel({
  slug,
  message,
  link,
  phone,
  hasContact,
  seen,
}: {
  slug: string;
  message: string;
  link: string;
  /** Digits with country code, or null to let WhatsApp ask who to send it to. */
  phone: string | null;
  hasContact: boolean;
  /** When the client last opened their report, e.g. "Opened 2h ago, 5 times since Fri 18 Dec". */
  seen: { text: string; tone: "good" | "muted" };
}) {
  const [text, setText] = useState(message);
  // A new link (or fresh numbers) changes the message: take it, unless it's been edited.
  const [base, setBase] = useState(message);
  if (message !== base) {
    setBase(message);
    if (text === base) setText(message);
  }
  const [copied, setCopied] = useState<"message" | "link" | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const copy = async (what: "message" | "link") => {
    try {
      await navigator.clipboard.writeText(what === "message" ? text : link);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setError("Couldn't copy: select the text and copy it instead.");
    }
  };

  return (
    <div className="space-y-3 px-4 py-3">
      <label htmlFor={`bump-${slug}`} className="sr-only">Message to the client</label>
      <textarea
        id={`bump-${slug}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={9}
        className="input resize-y font-[inherit] leading-relaxed"
      />
      <div className="flex flex-wrap items-center gap-2">
        <a href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
          <WhatsAppIcon /> {phone ? "Send on WhatsApp" : "Open WhatsApp"}
        </a>
        <button type="button" className="btn" onClick={() => copy("message")}>
          {copied === "message" ? "Copied" : "Copy message"}
        </button>
        {text !== message && (
          <button type="button" className="btn" onClick={() => setText(message)}>
            Reset
          </button>
        )}
      </div>
      {!phone && (
        <p className="text-xs text-ink-2">
          {hasContact ? "Add their" : "Add the client's name and"} WhatsApp number in{" "}
          <Link href={`/settings/clients/${slug}`} className="underline underline-offset-2">Settings</Link> to open their chat straight away.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-xs">
        <span className="text-ink-2">Their lead report:</span>
        <span className={`inline-flex items-center whitespace-nowrap rounded-full border border-line px-2 py-0.5 font-medium ${seen.tone === "good" ? "text-good-text" : "text-ink-2"}`} title="Opens by the client. Your team's views and WhatsApp link previews aren't counted.">
          <EyeIcon /> {seen.text}
        </span>
        <a href={link} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
          Open
        </a>
        <button type="button" className="font-medium underline underline-offset-2" onClick={() => copy("link")}>
          {copied === "link" ? "Copied" : "Copy link"}
        </button>
        <button
          type="button"
          className="text-ink-2 underline underline-offset-2 hover:text-ink disabled:opacity-50"
          disabled={pending}
          onClick={() => {
            if (!confirm("Make a new link? The old one stops working straight away.")) return;
            setError(null);
            start(async () => {
              const r = await newReportLink(slug);
              if (!r.ok) setError(r.message ?? "Couldn't make a new link.");
            });
          }}
        >
          {pending ? "Making a new link…" : "New link"}
        </button>
        <span className="text-ink-2">No login needed. Anyone with the link can see these leads, so only send it to the client.</span>
      </div>
      {error && <p className="text-xs text-bad-text" role="alert">{error}</p>}
    </div>
  );
}

function EyeIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="mr-1">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function WhatsAppIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="mr-1.5">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.2-.3-.2-.5-.3z" />
    </svg>
  );
}
