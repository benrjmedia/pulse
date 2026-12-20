import Link from "next/link";
import { prettyDate } from "@/lib/dates";
import { writerName, type AiProvider } from "@/lib/summary";
import type { WeeklySummary } from "@/lib/types";
import { SummaryButton } from "./SummaryButton";

const DAY = 86_400_000;

const WRITER: Record<AiProvider, string> = { grok: "Grok", claude: "Claude", builtin: "Pulse" };

/** A short written read of the client's last 7 complete days, above the directions. */
export function WeeklySummaryCard({ slug, summary, provider, now }: { slug: string; summary?: WeeklySummary; provider: AiProvider; now: number }) {
  if (!summary) {
    return (
      <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-sm text-ink-2">
          No weekly summary for this client yet. {WRITER[provider]} reads the last 7 days and says what changed and what to do.
          {provider === "builtin" && (
            <>
              {" "}
              <Link href="/settings#weekly-summary" className="underline underline-offset-2 hover:text-ink">
                Add a Grok or Claude key
              </Link>{" "}
              for an AI-written one.
            </>
          )}
        </p>
        <SummaryButton slug={slug} label="Write summary" />
      </div>
    );
  }
  const old = now - summary.writtenAt > 8 * DAY;
  const written = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(summary.writtenAt);
  return (
    <section className="card overflow-hidden" aria-labelledby="weekly-summary-title">
      <div className="border-b border-line px-4 py-3">
        <h2 id="weekly-summary-title" className="text-xs font-medium uppercase tracking-wide text-ink-2">
          This week, in short
        </h2>
        <p className="mt-1 text-base font-semibold leading-snug">{summary.headline}</p>
      </div>
      <div className="grid gap-4 px-4 py-3 md:grid-cols-2">
        <div>
          <h3 className="text-sm font-semibold">What changed</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {summary.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Do this week</h3>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
            {summary.actions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ol>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2 text-xs text-ink-2">
        <span className={old ? "text-bad-text" : ""}>
          Written by {writerName(summary.model)} on {written} · covers {prettyDate(summary.since)} to {prettyDate(summary.until)}
          {old ? " · out of date" : ""}
        </span>
        <SummaryButton slug={slug} label={old ? "Write this week's" : "Rewrite"} />
      </div>
    </section>
  );
}
