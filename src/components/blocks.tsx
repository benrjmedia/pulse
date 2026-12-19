import { addDays, todayLocal } from "@/lib/dates";
import { ago, mins, money, num, pct, shortDate } from "@/lib/format";
import type { CampaignRow, ClientReport, LeadToAction, StaleDeal } from "@/lib/types";
import { leadWork } from "@/lib/bump";
import { CHANNEL_LABEL, ChannelDot, SeverityIcon } from "./ui";
import { Meter, ReplyBars, within5Tone } from "./viz";

// ---------- funnel: what the paid channels actually produced ----------

export function Funnel({ r }: { r: ClientReport }) {
  const paid = r.channels.filter((c) => c.channel !== "other");
  const sum = (k: "platformLeads" | "ghlLeads" | "booked" | "showed" | "won") => paid.reduce((s, c) => s + c[k], 0);
  const steps = [
    { label: "Ads report", value: sum("platformLeads"), note: "Meta + Google leads/conversions" },
    { label: "Leads in GHL", value: sum("ghlLeads"), note: "contacts from Meta + Google" },
    { label: "Booked", value: sum("booked"), note: r.booking.mode === "stage" ? `reached ${r.booking.stage}` : "have an appointment" },
    { label: "Showed", value: sum("showed"), note: "marked showed" },
    { label: "Won", value: sum("won"), note: money(paid.reduce((s, c) => s + c.revenue, 0), r.client.currency) },
  ].filter((s) => r.bookingTracked || (s.label !== "Booked" && s.label !== "Showed"));
  const max = Math.max(1, ...steps.map((s) => s.value));
  const other = r.channels.find((c) => c.channel === "other");
  return (
    <div className="px-4 py-3">
      <ol className="space-y-2.5">
        {steps.map((s, i) => {
          const prev = i > 0 ? steps[i - 1].value : null;
          const conv = prev ? s.value / prev : null;
          const w = (s.value / max) * 100;
          return (
            <li key={s.label} className="grid grid-cols-[96px_1fr] items-center gap-3 text-xs">
              <div>
                <div className="font-medium text-ink">{s.label}</div>
                <div className="text-ink-2">{conv != null ? `${pct(conv)} of previous` : " "}</div>
              </div>
              <div className="flex items-center gap-2">
                <div className="h-5 rounded-r" style={{ width: `max(${w}%, 2px)`, background: "var(--total)" }} title={s.note} />
                <span className="tabular whitespace-nowrap text-sm font-semibold">{num(s.value)}</span>
              </div>
            </li>
          );
        })}
      </ol>
      {other && other.ghlLeads > 0 && (
        <p className="mt-3 text-xs text-ink-2">
          Plus {other.ghlLeads} organic / unattributed leads ({r.bookingTracked ? `${other.booked} booked, ` : ""}{money(other.revenue, r.client.currency)} won), not counted above.
        </p>
      )}
    </div>
  );
}

// ---------- budget pacing meter ----------

export function Pacing({ r }: { r: ClientReport }) {
  const p = r.pacing;
  const c = r.client.currency;
  if (!p) {
    return (
      <p className="px-4 py-3 text-xs text-ink-2">
        {r.range.until < addDays(todayLocal(), -1) ? "Pacing is for this month. Pick a range that includes this week to see it." : "Not enough complete days yet."}
      </p>
    );
  }
  const soFar = p.spentSoFar != null ? `${money(p.spentSoFar, c)} spent so far this month` : null;
  if (!r.adsRunning.meta && !r.adsRunning.google) {
    return (
      <p className="px-4 py-3 text-sm text-ink-2">
        No ads running right now{soFar ? `. ${soFar}` : ""}.
      </p>
    );
  }
  if (!p.monthlyBudget) {
    return (
      <p className="px-4 py-3 text-sm">
        On track for <strong>{money(p.projectedMonth, c)}</strong> this month ({money(p.avgDailySpend, c)}/day{soFar ? `, ${soFar}` : ""}). Set a
        monthly budget for this client in Settings to compare.
      </p>
    );
  }
  const share = p.projectedMonth / p.monthlyBudget;
  const state = share > 1.1 ? "critical" : share > 1 || share < 0.85 ? "warning" : "good";
  const fill = state === "critical" ? "var(--critical)" : state === "warning" ? "var(--warning)" : "var(--total)";
  const label = share > 1.1 ? "Overspending" : share > 1 ? "Slightly over" : share < 0.85 ? "Underspending" : "On budget";
  return (
    <div className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm">
          On track for <strong>{money(p.projectedMonth, c)}</strong> of {money(p.monthlyBudget, c)}
        </span>
        <span className="inline-flex items-center gap-1 text-xs font-medium">
          <SeverityIcon severity={state === "good" ? "good" : state === "critical" ? "critical" : "warning"} size={13} />
          {label}
        </span>
      </div>
      <div className="relative mt-2 h-2 rounded-full" style={{ background: "var(--total-track)" }} role="meter" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={150} aria-label="Projected spend vs monthly budget">
        <div className="h-2 rounded-full" style={{ width: `${Math.min(100, (share / 1.5) * 100)}%`, background: fill }} />
        <div className="absolute -top-1 h-4 w-px" style={{ left: `${(1 / 1.5) * 100}%`, background: "var(--ink-2)" }} title="Budget" />
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-ink-2">
        <span>
          {money(p.avgDailySpend, c)}/day over the last week{soFar ? ` · ${soFar}` : ""}
        </span>
        <span>Budget line = {pct(1)}</span>
      </div>
    </div>
  );
}

// ---------- tables ----------

export function ChannelTable({ r }: { r: ClientReport }) {
  const c = r.client.currency;
  return (
    <div className="overflow-x-auto">
      <table className="data">
        <thead>
          <tr>
            <th>Channel</th>
            <th className="num">Spend</th>
            <th className="num">Ads report</th>
            <th className="num">Leads in GHL</th>
            <th className="num">Match</th>
            <th className="num">True CPL</th>
            <th className="num">Booked</th>
            <th className="num">Cost / booking</th>
            <th className="num">Won</th>
            <th className="num">Revenue</th>
            <th className="num">ROAS</th>
          </tr>
        </thead>
        <tbody>
          {r.channels.map((ch) => {
            const paid = ch.channel !== "other";
            return (
              <tr key={ch.channel}>
                <td>
                  <span className="inline-flex items-center gap-2 font-medium">
                    <ChannelDot channel={ch.channel} />
                    {CHANNEL_LABEL[ch.channel]}
                  </span>
                </td>
                <td className="num">{paid ? money(ch.spend, c) : "–"}</td>
                <td className="num">{paid ? num(ch.platformLeads) : "–"}</td>
                <td className="num font-medium">{num(ch.ghlLeads)}</td>
                <td className="num">{pct(ch.matchRate)}</td>
                <td className="num font-medium">{money(ch.cpl, c)}</td>
                <td className="num">{r.bookingTracked ? num(ch.booked) : "–"}</td>
                <td className="num">{money(ch.costPerBooking, c)}</td>
                <td className="num">{num(ch.won)}</td>
                <td className="num">{money(ch.revenue, c)}</td>
                <td className="num">{ch.roas != null ? `${num(ch.roas, 1)}×` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CplCell({ cpl, target, currency, basis }: { cpl: number | null; target: number; currency?: string; basis: "ghl" | "platform" }) {
  if (cpl == null) return <span className="text-ink-2">No leads</span>;
  const s = cpl <= target ? "good" : cpl > 1.5 * target ? "critical" : "warning";
  const label = s === "good" ? "on target" : `${pct(cpl / target - 1)} over target`;
  return (
    <span className="inline-flex items-center justify-end gap-1.5" title={label}>
      <SeverityIcon severity={s} size={12} />
      <span className="font-medium">{money(cpl, currency)}</span>
      {basis === "platform" && <span className="text-ink-2">*</span>}
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** "running", "paused", or "on, no spend in 3 days" for a campaign left on that isn't delivering. */
function campaignState(x: CampaignRow): string {
  if (x.running) return "running";
  const status = x.status.toLowerCase().replace(/_/g, " ");
  return status === "active" || status === "enabled" || status === "in process" || status === "with issues"
    ? "on, but no spend in 3 days"
    : status;
}

export function CampaignTable({ r }: { r: ClientReport }) {
  const c = r.client.currency;
  const anyPlatformBasis = r.campaigns.some((x) => x.cplBasis === "platform");
  if (!r.campaigns.length) return <p className="px-4 py-6 text-sm text-ink-2">No campaign spend in this period.</p>;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data">
          <thead>
            <tr>
              <th>Campaign</th>
              <th className="num">Spend</th>
              <th className="num">Budget</th>
              <th className="num">Ads report</th>
              <th className="num">GHL leads</th>
              <th className="num">CPL vs {money(r.client.targets.cpl, c)}</th>
              <th className="num">CTR</th>
              <th>Signals</th>
            </tr>
          </thead>
          <tbody>
            {r.campaigns.map((x) => (
              <tr key={`${x.platform}-${x.id}`} className={x.running ? undefined : "text-ink-2"}>
                <td className="max-w-[320px]">
                  <div className="flex items-center gap-2">
                    <ChannelDot channel={x.platform} />
                    <span className="truncate font-medium" title={x.name}>{x.name}</span>
                  </div>
                  <div className="ml-[18px] text-xs text-ink-2">
                    {x.platform === "meta" ? "Meta" : "Google"} · {campaignState(x)}
                  </div>
                </td>
                <td className="num">{money(x.spend, c)}</td>
                <td className="num text-ink-2">{x.dailyBudget ? `${money(x.dailyBudget, c)}/d` : "–"}</td>
                <td className="num">{num(x.platformLeads, x.platformLeads % 1 ? 1 : 0)}</td>
                <td className="num font-medium">{num(x.ghlLeads)}</td>
                <td className="num">
                  <CplCell cpl={x.cpl} target={r.client.targets.cpl} currency={c} basis={x.cplBasis} />
                </td>
                <td className="num">{pct(x.ctr, 2)}</td>
                <td className="whitespace-nowrap text-xs text-ink-2">
                  {x.platform === "meta"
                    ? x.frequency != null && `Frequency ${num(x.frequency, 1)}`
                    : [
                        x.budgetLostIS != null && `Lost to budget ${pct(x.budgetLostIS)}`,
                        x.rankLostIS != null && `Lost to rank ${pct(x.rankLostIS)}`,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {anyPlatformBasis && (
        <p className="border-t border-line px-4 py-2 text-xs text-ink-2">
          * Uses the platform&apos;s own lead count: too few GHL leads carry a campaign ID to match them. Add utm_campaign to the ads to fix it.
        </p>
      )}
    </>
  );
}

// ---------- lead handling: is the client working their leads? ----------

function Figure({ label, value, tone, children }: { label: string; value: string; tone?: "good" | "warning" | "critical"; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="text-xs text-ink-2">{label}</div>
      <div className={`inline-flex items-center gap-1.5 text-3xl font-semibold tracking-tight ${tone === "critical" ? "text-bad-text" : ""}`}>
        {tone && <SeverityIcon severity={tone} size={16} />}
        {value}
      </div>
      {children}
    </div>
  );
}

export function LeadHandling({ r }: { r: ClientReport }) {
  const sp = r.speed;
  const st = r.speedStatus;
  const w = leadWork(r);
  if (!sp) {
    const text =
      st.state === "error" ? `Couldn't read GHL conversations: ${st.message ?? "unknown error"}`
      : st.state === "off" ? (st.message ?? "Connect GHL to measure how fast leads get a reply.")
      : r.range.until < addDays(todayLocal(), -1) ? "Reply times cover the last 7 days. Pick a date range that includes this week to see them."
      : "No leads in the last 7 days to measure yet.";
    return (
      <div className="space-y-3 px-4 py-4">
        <Figure label="Leads waiting for a call" value={num(w.waiting)} tone={w.waiting ? "warning" : "good"} />
        <p className="text-xs text-ink-2">{text}</p>
      </div>
    );
  }
  const median = sp.medianMins;
  return (
    <div className="space-y-4 px-4 py-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Figure label="Waiting for a call" value={num(w.waiting)} tone={w.waiting === 0 ? "good" : undefined} />
        <Figure label="No reply at all" value={num(sp.noReply)} tone={sp.noReply === 0 ? "good" : sp.noReply >= 3 || sp.noReply / sp.leads >= 0.2 ? "critical" : "warning"} />
        <Figure label="Answered in 5 min" value={pct(sp.within5)} tone={within5Tone(sp.within5) === "neutral" ? undefined : (within5Tone(sp.within5) as "good" | "warning" | "critical")}>
          <Meter value={sp.within5} tone={within5Tone(sp.within5)} mark={0.8} label="Share of leads answered within 5 minutes, aim 80%" height={6} />
        </Figure>
        <Figure label="Median first reply" value={median == null ? "–" : mins(median)} />
      </div>
      <div>
        <div className="mb-2 text-xs text-ink-2">{num(sp.leads)} leads since {shortDate(sp.since)}, by how long the first reply took</div>
        <ReplyBars speed={sp} />
      </div>
      <details className="text-xs text-ink-2">
        <summary className="cursor-pointer hover:text-ink">How this is measured</summary>
        <p className="mt-1.5">
          Leads at least 15 minutes old. A reply is an SMS, WhatsApp, call or DM from GHL. Emails don&apos;t count, so
          auto-confirmations can&apos;t hide a slow reply. {pct(sp.teamTouched)} got a call or message from a person, not just the AI or a workflow.
        </p>
        {sp.outbound.length > 0 && (
          <p className="mt-1">
            Outbound in GHL since {shortDate(sp.since)}: counted{" "}
            {sp.outbound.filter((o) => o.counted).map((o) => `${messageTypeName(o.type)} ${num(o.count)}`).join(" · ") || "none"}
            {sp.outbound.some((o) => !o.counted) && (
              <>; not counted {sp.outbound.filter((o) => !o.counted).map((o) => `${messageTypeName(o.type)} ${num(o.count)}`).join(" · ")}</>
            )}
            .
          </p>
        )}
      </details>
    </div>
  );
}

const TYPE_NAMES: Record<string, string> = {
  TYPE_SMS: "SMS", TYPE_WHATSAPP: "WhatsApp", TYPE_CALL: "calls", TYPE_PHONE: "calls", TYPE_CUSTOM_CALL: "calls",
  TYPE_EMAIL: "email", TYPE_CUSTOM_EMAIL: "email", TYPE_FACEBOOK: "Facebook", TYPE_FB_MESSENGER: "Messenger",
  TYPE_INSTAGRAM: "Instagram", TYPE_WEBCHAT: "web chat", TYPE_LIVE_CHAT: "live chat", TYPE_GMB: "Google Business",
  TYPE_CUSTOM_SMS: "custom SMS", TYPE_CUSTOM_PROVIDER_SMS: "custom SMS", TYPE_RCS: "RCS", TYPE_GROUP_SMS: "group SMS",
  TYPE_TIKTOK: "TikTok",
};
/** GHL's message type in plain words; unknown types keep their own name so they can be added. */
function messageTypeName(type: string): string {
  return TYPE_NAMES[type] ?? type;
}

export function LeadsTable({ leads }: { leads: LeadToAction[] }) {
  const showReply = leads.some((l) => l.firstReplyMins !== undefined);
  if (!leads.length) return <p className="px-4 py-6 text-sm text-ink-2">Every recent lead has a booking or has moved on. 👏</p>;
  return (
    <div className="max-h-[420px] overflow-auto">
      <table className="data">
        <thead className="sticky top-0 bg-surface">
          <tr>
            <th>Lead</th>
            <th>Phone</th>
            <th>Source</th>
            <th>Came in</th>
            {showReply && <th>First reply</th>}
            <th>Stage</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => (
            <tr key={l.id}>
              <td className="font-medium">{l.name}</td>
              <td className="tabular whitespace-nowrap">
                {l.phone ? (
                  <a href={`tel:${l.phone.replace(/\s/g, "")}`} className="underline-offset-2 hover:underline">
                    {l.phone}
                  </a>
                ) : (
                  <span className="text-ink-2">–</span>
                )}
              </td>
              <td>
                <span className="inline-flex items-center gap-2">
                  <ChannelDot channel={l.channel} />
                  <span className="text-ink-2">{l.sourceLabel}</span>
                </span>
              </td>
              <td className={`whitespace-nowrap ${l.ageHours > 48 ? "text-bad-text" : ""}`}>{ago(l.ageHours)}</td>
              {showReply && (
                <td className="whitespace-nowrap">
                  {l.firstReplyMins === null ? (
                    <span className="font-medium text-bad-text">No reply</span>
                  ) : l.firstReplyMins === undefined ? (
                    <span className="text-ink-2">–</span>
                  ) : (
                    <span className={l.firstReplyMins > 5 ? "text-bad-text" : ""}>{mins(l.firstReplyMins)}</span>
                  )}
                </td>
              )}
              <td className="text-ink-2">{l.stage ?? "No opportunity"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StaleTable({ deals, currency }: { deals: StaleDeal[]; currency?: string }) {
  if (!deals.length) return <p className="px-4 py-6 text-sm text-ink-2">No deals stuck for 14+ days.</p>;
  return (
    <div className="max-h-[420px] overflow-auto">
      <table className="data">
        <thead className="sticky top-0 bg-surface">
          <tr>
            <th>Deal</th>
            <th>Stage</th>
            <th className="num">Value</th>
            <th className="num">Stuck for</th>
          </tr>
        </thead>
        <tbody>
          {deals.slice(0, 50).map((d) => (
            <tr key={d.id}>
              <td className="font-medium">{d.name}</td>
              <td className="text-ink-2">{d.stage}</td>
              <td className="num">{d.value ? money(d.value, currency) : "–"}</td>
              <td className="num">{Math.floor(d.daysInStage)} days</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
