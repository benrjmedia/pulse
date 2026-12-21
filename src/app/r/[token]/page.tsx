import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { leadWork, waNumber } from "@/lib/bump";
import { getClientReport } from "@/lib/data";
import { ago, mins, money, num, pct } from "@/lib/format";
import { clientForToken } from "@/lib/share";
import { notAClientView, recordView } from "@/lib/views";
import type { ClientReport, LeadToAction } from "@/lib/types";
import { ChannelDot, SeverityIcon } from "@/components/ui";
import { Meter, ReplyBars, within5Tone } from "@/components/viz";

/**
 * The client's own lead report: no login, reached only through its secret link. It shows the
 * client's leads from the last 7 days that still need a reply or a call, and nothing else.
 */
export const metadata: Metadata = {
  title: "Your leads",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function ReportPage(props: PageProps<"/r/[token]">) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6 sm:py-10">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-line" aria-busy="true" aria-label="Loading" />}>
        <Report params={props.params} />
      </Suspense>
    </main>
  );
}

async function Report({ params }: { params: PageProps<"/r/[token]">["params"] }) {
  const { token } = await params;
  await connection();
  const client = await clientForToken(token);
  if (!client) notFound();
  // Count the client opening it (not the team, not WhatsApp's link preview), after the page is sent.
  const h = await headers();
  if (!notAClientView(h.get("authorization"), h.get("user-agent"))) after(() => recordView(client.slug).catch(() => undefined));
  const r = await getClientReport(client.slug, "7d");
  if (!r) notFound();
  const w = leadWork(r);
  const c = r.client.currency ?? "GBP";
  const updated = r.fetchedAt ? Math.max(0, Math.round((Date.now() - r.fetchedAt) / 60_000)) : null;

  return (
    <div className="space-y-4">
      <header>
        <p className="text-sm text-ink-2">Your leads · last 7 days</p>
        <h1 className="text-2xl font-semibold tracking-tight">{r.client.name}</h1>
      </header>

      <Hero r={r} />

      {r.speed && (
        <section className="card grid grid-cols-3 divide-x divide-line">
          <Figure label="New leads" value={num(w.leads)} />
          <Figure label="Answered in 5 min" value={pct(w.within5)} warn={within5Tone(w.within5) === "warning" || within5Tone(w.within5) === "critical"}>
            <Meter value={w.within5} tone={within5Tone(w.within5)} mark={0.8} label="Share of leads answered within 5 minutes, aim 80%" height={6} />
          </Figure>
          <Figure label="No reply yet" value={num(w.noReply)} bad={w.noReply > 0} />
        </section>
      )}

      {r.speed && (
        <section className="card p-4">
          <h2 className="text-sm font-semibold">How fast leads heard back</h2>
          <p className="mb-3 mt-0.5 text-xs text-ink-2">First SMS, WhatsApp or call after the lead came in</p>
          <ReplyBars speed={r.speed} />
        </section>
      )}

      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">Call these leads</h2>
          <p className="mt-0.5 text-xs text-ink-2">
            Not booked in yet{r.speed ? ", no reply first" : ""}. They drop off this list once they&apos;re booked.
          </p>
        </div>
        {r.leadsToAction.length ? (
          <ul className="divide-y divide-line">
            {r.leadsToAction.map((l) => (
              <LeadRow key={l.id} l={l} currency={c} />
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-ink-2">
            <SeverityIcon severity="good" /> Every lead from this week is booked in or has moved on.
          </p>
        )}
      </section>

      {r.staleDeals.length > 0 && (
        <section className="card overflow-hidden">
          <div className="border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Deals gone quiet</h2>
            <p className="mt-0.5 text-xs text-ink-2">No movement in 2+ weeks. A quick check-in often gets them over the line.</p>
          </div>
          <ul className="divide-y divide-line">
            {r.staleDeals.slice(0, 15).map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-medium">{d.name}</div>
                  <div className="text-xs text-ink-2">{d.stage} · {Math.floor(d.daysInStage)} days</div>
                </div>
                {d.value > 0 && <div className="shrink-0 font-semibold">{money(d.value, c)}</div>}
              </li>
            ))}
          </ul>
          {r.staleDeals.length > 15 && <p className="border-t border-line px-4 py-2 text-xs text-ink-2">Showing the 15 biggest of {r.staleDeals.length}.</p>}
        </section>
      )}

      <p className="pb-6 text-center text-xs text-ink-2">
        {updated != null ? `Updated ${updated < 2 ? "just now" : `${updated} min ago`}. ` : ""}This page updates itself, so it&apos;s always the latest list.
      </p>
    </div>
  );
}

function Hero({ r }: { r: ClientReport }) {
  const w = leadWork(r);
  const ok = w.waiting === 0;
  return (
    <section className="card flex items-center gap-4 p-5">
      <SeverityIcon severity={ok ? "good" : w.noReply > 0 ? "critical" : "warning"} size={28} />
      <div>
        <div className="text-5xl font-semibold leading-none tracking-tight">{ok ? "0" : num(w.waiting)}</div>
        <div className="mt-1.5 text-sm text-ink-2">
          {ok
            ? "leads waiting on you. Every lead from this week is booked in or has moved on."
            : `${w.waiting === 1 ? "lead is" : "leads are"} waiting on you${w.noReply ? `, ${num(w.noReply)} with no reply at all` : ""}`}
        </div>
      </div>
    </section>
  );
}

function Figure({ label, value, bad, warn, children }: { label: string; value: string; bad?: boolean; warn?: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 p-3 sm:p-4">
      <div className="text-xs text-ink-2">{label}</div>
      <div className={`inline-flex items-center gap-1.5 text-2xl font-semibold tracking-tight ${bad ? "text-bad-text" : ""}`}>
        {bad && <SeverityIcon severity="critical" size={14} />}
        {warn && !bad && <SeverityIcon severity="warning" size={14} />}
        {value}
      </div>
      {children}
    </div>
  );
}

function LeadRow({ l, currency }: { l: LeadToAction; currency: string }) {
  const wa = waNumber(l.phone, currency);
  const status =
    l.firstReplyMins === null
      ? { icon: "critical" as const, text: "No reply yet" }
      : l.firstReplyMins === undefined
        ? { icon: "warning" as const, text: "Not booked yet" }
        : { icon: "warning" as const, text: `Replied after ${mins(l.firstReplyMins)}, not booked` };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{l.name}</div>
        <div className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-medium">
          <SeverityIcon severity={status.icon} size={12} />
          {status.text}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
          <span>Came in {ago(l.ageHours)}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <ChannelDot channel={l.channel} /> {l.sourceLabel}
          </span>
        </div>
      </div>
      {l.phone && (
        <div className="flex shrink-0 gap-2">
          <a href={`tel:${l.phone.replace(/\s/g, "")}`} className="btn" aria-label={`Call ${l.name}`}>
            Call
          </a>
          {wa && (
            <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" className="btn" aria-label={`WhatsApp ${l.name}`}>
              WhatsApp
            </a>
          )}
        </div>
      )}
    </li>
  );
}
