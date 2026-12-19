"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { RANGE_OPTIONS } from "@/lib/dates";
import type { RangeKey } from "@/lib/types";

/**
 * Date range tabs. The clicked tab lights up at once and pulses until the new range has loaded;
 * `data-switching` fades the page's numbers meanwhile (see globals.css).
 */
export function RangeTabs({ current, basePath }: { current: RangeKey; basePath: string }) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  const [target, setTarget] = useState<RangeKey>(current);
  const selected = loading ? target : current;
  return (
    <div
      className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1 text-sm"
      data-switching={loading ? "" : undefined}
      aria-busy={loading || undefined}
    >
      {RANGE_OPTIONS.map((o) => {
        const href = `${basePath}?range=${o.key}`;
        const on = o.key === selected;
        return (
          <Link
            key={o.key}
            href={href}
            // Runs for plain clicks only (not Ctrl/Cmd-click to a new tab).
            onNavigate={(e) => {
              if (o.key === current && !loading) return;
              e.preventDefault();
              setTarget(o.key);
              startLoading(() => router.push(href));
            }}
            className={`rounded-md px-2.5 py-1 ${on ? "bg-ink font-medium text-surface" : "text-ink-2 hover:bg-hover hover:text-ink"} ${on && loading ? "animate-pulse" : ""}`}
            aria-current={o.key === current ? "page" : undefined}
          >
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}
