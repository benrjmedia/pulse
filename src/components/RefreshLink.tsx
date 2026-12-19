"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import type { RangeKey } from "@/lib/types";

/**
 * "Updated X min ago · Refresh data". Refreshing fetches everything live, which takes a few
 * seconds, so the link says "Refreshing…" and fades the page until the new data is in.
 */
export function RefreshLink({ basePath, range, fetchedAt }: { basePath: string; range: RangeKey; fetchedAt?: number }) {
  const router = useRouter();
  const [busy, startRefresh] = useTransition();
  const href = `${basePath}?range=${range}&fresh=1`;
  const mins = fetchedAt ? Math.max(0, Math.round((Date.now() - fetchedAt) / 60_000)) : null;
  const age =
    mins == null ? null : mins < 1 ? "Updated just now" : mins < 90 ? `Updated ${mins} min ago` : `Updated ${Math.round(mins / 60)}h ago`;
  return (
    <span className="text-xs text-ink-2" data-switching={busy ? "" : undefined} aria-busy={busy || undefined}>
      {age && (
        <span title="Data is kept for a few minutes so pages load fast" suppressHydrationWarning>
          {age} ·{" "}
        </span>
      )}
      {busy ? (
        <span className="animate-pulse">Refreshing…</span>
      ) : (
        <Link
          href={href}
          prefetch={false}
          onNavigate={(e) => {
            e.preventDefault();
            startRefresh(() => router.push(href));
          }}
          className="underline-offset-2 hover:text-ink hover:underline"
        >
          Refresh data
        </Link>
      )}
    </span>
  );
}
