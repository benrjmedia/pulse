"use client";

import { useState, useTransition } from "react";
import { writeSummaryAction } from "@/app/summary-actions";

export function SummaryButton({ slug, label }: { slug: string; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await writeSummaryAction(slug);
            setError(r.ok ? undefined : r.message);
          })
        }
      >
        {pending ? "Writing… about 30 seconds" : label}
      </button>
      {error && (
        <span role="alert" className="text-xs text-bad-text">
          {error}
        </span>
      )}
    </span>
  );
}
