import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { DirectionActions, HiddenNote } from "@/components/DirectionActions";
import { LaunchToggle, UpdatePanel } from "@/components/TodayControls";
import { ChannelDot, DirectionList, Section, SeverityIcon, Skeleton } from "@/components/ui";
import { Bar, CplMeter } from "@/components/viz";
import { waNumber } from "@/lib/bump";
import { localDate, prettyDate } from "@/lib/dates";
import { money, num } from "@/lib/format";
import { planLabel } from "@/lib/plans-shared";
import { firstStep } from "@/lib/priorities";
import { CALLS, campaignLink, type CallTone } from "@/lib/today";
import { getToday } from "@/lib/today-data";
import { keysOf, knownOwners, todoFor } from "@/lib/todo-shared";

export const metadata = { title: "Today · Pulse" };

export default function TodayPage() {
  return (
    <Suspense fallback={<Skeleton />}>
      <Today />
    </Suspense>
  );
}

const dayName = (date: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

async function Today() {
  await connection();
  const { friday, isFriday, afterFriday, now, todos, directions: all, openTodos, calls, toDecide, updates, due, launches, toLaunch: notLaunched, today } = await getToday();
  const maxSpend = Math.max(0, ...calls.map((x) => x.c.spend));
  const owners = knownOwners(todos);
  const toLaunch = notLaunched.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Today</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            {dayName(today, { weekday: "long", day: "numeric", month: "long" })} · to-dos and ad calls from the last 30 days, same as the morning email
          </p>
        </div>
        {isFriday && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-sm font-medium">
            <SeverityIcon severity="opportunity" size={14} /> Launch day: new ads go live
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile href="#todo" label="To do" value={openTodos.length} sub={`${openTodos.filter((d) => d.severity === "critical").length} to fix now`} tone={openTodos.some((d) => d.severity === "critical") ? "critical" : undefined} />
        <Tile href="#ads" label="Ad calls to make" value={toDecide.length} sub={`${calls.length} campaigns running`} tone={toDecide.some((x) => x.call === "pause") ? "critical" : toDecide.length ? "warning" : undefined} />
        <Tile href="#updates" label="Client updates due" value={due.length} sub={`${updates.filter((u) => u.sentToday).length} sent today`} tone={due.length ? "warning" : undefined} />
        <Tile
          href="#launch"
          label={isFriday ? "New ads today" : afterFriday ? "New ads this week" : `New ads ${dayName(friday, { weekday: "short", day: "numeric", month: "short" })}`}
          value={toLaunch}
          sub={toLaunch ? `${toLaunch === 1 ? "client" : "clients"} still to launch` : "all launched this week"}
          tone={toLaunch && (isFriday || afterFriday) ? "warning" : undefined}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Section id="todo" className="lg:col-span-7" title="To do" sub="Across every client, most important first. Done hides it for 3 days.">
          <DirectionList directions={all} showClient todos={todos} limit={15} empty="Nothing to do. Nice." />
        </Section>

        <Section id="updates" className="lg:col-span-5" title="Client updates" sub="A short “we're on it” message. Edit it, then send it on WhatsApp.">
          {updates.length ? (
            <ul className="divide-y divide-line">
              {updates.map(({ r, status, sentToday, message }, i) => (
                <li key={r.client.slug}>
                  <details className="group" open={i === 0 && status.due}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-hover">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{r.client.name}</span>
                        <span className="text-xs text-ink-2">
                          {status.paused ? "Paused while ads are off" : status.every === 0 ? "Updates off" : status.every === 1 ? "Daily" : "Every other day"}
                          {" · "}
                          {status.last == null ? "none sent yet" : sentToday ? "sent today" : `last sent ${status.daysSince === 1 ? "yesterday" : `${status.daysSince} days ago`}`}
                        </span>
                      </span>
                      <UpdateChip due={status.due} sentToday={sentToday} off={status.every === 0} />
                    </summary>
                    <div className="px-4 pb-4">
                      <UpdatePanel slug={r.client.slug} message={message} phone={waNumber(r.client.contactPhone, r.client.currency)} sentToday={sentToday} />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-ink-2">No clients yet.</p>
          )}
        </Section>
      </div>

      <Section
        id="ads"
        title="Ads: make the call"
        sub="Every running campaign. Make the change in Ads Manager or Google Ads, then mark it done. Calls need action first."
      >
        {calls.length ? (
          <ul className="divide-y divide-line">
            {calls.map(({ r, c, call, d }) => {
              const t = d ? todoFor(todos, d, now) : null;
              const link = campaignLink(r, c);
              const meta = CALLS[call];
              return (
                <li key={`${r.client.slug}-${c.platform}-${c.id}`} className={`grid grid-cols-1 items-start gap-x-5 gap-y-2 px-4 py-3 md:grid-cols-[112px_minmax(0,1.6fr)_minmax(0,1fr)_150px] ${t?.hidden ? "opacity-60" : ""}`}>
                  <CallChip label={meta.label} tone={meta.tone} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <ChannelDot channel={c.platform} />
                      <span className="truncate text-sm font-semibold" title={c.name}>{c.name}</span>
                    </div>
                    <div className="ml-[18px] text-xs text-ink-2">
                      <Link href={`/clients/${r.client.slug}#campaigns`} className="hover:text-ink hover:underline">{r.client.name}</Link>
                      {" · "}
                      {c.platform === "meta" ? "Meta" : "Google"}
                      {c.dailyBudget ? ` · ${money(c.dailyBudget, r.client.currency)}/day` : ""}
                    </div>
                    {d && <p className="ml-[18px] mt-1 text-xs">{firstStep(d)}</p>}
                    <div className="ml-[18px] mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <a href={link.href} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-2">
                        {link.label} ↗
                      </a>
                      {link.note && <span className="text-ink-2">{link.note}</span>}
                    </div>
                    {d && t && (t.hidden ? <div className="ml-[18px]"><HiddenNote keys={keysOf(d)} status={t.status} until={t.until} /></div> : <div className="ml-[18px]"><DirectionActions keys={keysOf(d)} owner={t.owner} owners={owners} title={d.title} /></div>)}
                  </div>
                  <div className="text-xs">
                    <div className="mb-1 flex items-baseline justify-between gap-2">
                      <span className="text-ink-2">Spend · {num(c.cplBasis === "ghl" ? c.ghlLeads : c.platformLeads)} leads</span>
                      <span className="tabular font-semibold">{money(c.spend, r.client.currency)}</span>
                    </div>
                    <Bar value={c.spend} max={maxSpend} color={`var(--${c.platform})`} height={6} />
                  </div>
                  <div className="text-xs">
                    <div className="mb-1 flex items-baseline justify-between gap-2">
                      <span className="text-ink-2">CPL vs {money(r.client.targets.cpl, r.client.currency)}</span>
                      <span className="tabular font-semibold">{c.cpl != null ? money(c.cpl, r.client.currency) : "No leads"}</span>
                    </div>
                    {c.cpl != null ? <CplMeter cpl={c.cpl} target={r.client.targets.cpl} /> : <div className="h-1.5 rounded-full" style={{ background: "var(--total-track)" }} />}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-4 py-6 text-sm text-ink-2">No campaigns running right now.</p>
        )}
      </Section>

      <Section
        id="launch"
        title={isFriday ? "New ads: launch day" : "New ads: Friday"}
        sub={
          isFriday
            ? "New ads go live today. Tired campaigns first; mark each client once their new ads are live."
            : afterFriday
              ? "This week's launch day has passed. Anyone not marked launched is listed first."
              : `Next launch ${dayName(friday, { weekday: "long", day: "numeric", month: "long" })}. Get the creatives ready, tired campaigns first.`
        }
      >
        {launches.length ? (
          <ul className="divide-y divide-line">
            {launches.map(({ r, last, launched, tired, running, planned }) => (
              <li key={r.client.slug} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 ${(!running || planned) && !launched ? "opacity-60" : ""}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    {launched ? <SeverityIcon severity="good" size={14} /> : tired.length ? <SeverityIcon severity="warning" size={14} /> : null}
                    <Link href={`/clients/${r.client.slug}`} className="hover:underline">{r.client.name}</Link>
                  </div>
                  <div className="mt-0.5 text-xs text-ink-2">
                    {launched ? `Launched this week (${dayName(localDate(last!), { weekday: "short" })})` : last ? `Last launch ${prettyDate(localDate(last))}` : "No launch marked yet"}
                    {" · "}
                    {planned
                      ? `${planLabel(planned, today)}, not counted`
                      : running
                        ? `${[r.adsRunning.meta && "Meta", r.adsRunning.google && "Google"].filter(Boolean).join(" and ")} running`
                        : "no ads running, nothing to launch"}
                    {tired.length > 0 && !launched && (
                      <>
                        {" · "}
                        <span className="text-ink">
                          tired: {tired.slice(0, 2).map((n) => `"${n}"`).join(", ")}
                          {tired.length > 2 ? ` +${tired.length - 2}` : ""}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                {((running && !planned) || launched) && <LaunchToggle slug={r.client.slug} launched={launched} />}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-6 text-sm text-ink-2">No clients with ad accounts yet.</p>
        )}
      </Section>
    </div>
  );
}

function Tile({ href, label, value, sub, tone }: { href: string; label: string; value: number; sub: string; tone?: "critical" | "warning" }) {
  return (
    <a href={href} className="card block px-4 py-3 hover:bg-hover">
      <div className="text-xs text-ink-2">{label}</div>
      <div className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
        {tone && <SeverityIcon severity={tone} size={16} />}
        {num(value)}
      </div>
      <div className="mt-0.5 text-xs text-ink-2">{sub}</div>
    </a>
  );
}

function CallChip({ label, tone }: { label: string; tone: CallTone }) {
  const border = tone === "critical" ? "border-critical text-bad-text" : tone === "good" ? "border-good text-good-text" : "border-line";
  return (
    <span className={`inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${border}`}>
      {tone !== "neutral" && <SeverityIcon severity={tone} size={12} />}
      {label}
    </span>
  );
}

function UpdateChip({ due, sentToday, off }: { due: boolean; sentToday: boolean; off: boolean }) {
  if (sentToday) return <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-ink-2"><SeverityIcon severity="good" size={12} /> Sent</span>;
  if (off) return <span className="shrink-0 text-xs text-ink-2">Off</span>;
  if (due) return <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs font-semibold"><SeverityIcon severity="warning" size={12} /> Due</span>;
  return <span className="shrink-0 text-xs text-ink-2">Not due</span>;
}
