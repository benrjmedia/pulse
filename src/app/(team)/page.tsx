import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAllReports } from "@/lib/data";
import { parseRangeKey, prettyDate, todayLocal } from "@/lib/dates";
import { leadWork } from "@/lib/bump";
import { cplTone, CplMeter, Meter, ReplyLegend, ReplySplit, ToneIcon, within5Tone } from "@/components/viz";
import { Sparkline } from "@/components/Sparkline";
import { change, money, num, pct, ratio } from "@/lib/format";
import { byPriority, mergeConnectionErrors } from "@/lib/priorities";
import { todoFor } from "@/lib/todo-shared";
import { getTodos } from "@/lib/todos";
import { getToday } from "@/lib/today-data";
import { firstStep } from "@/lib/priorities";
import { planLabel, planOn } from "@/lib/plans-shared";
import type { ClientReport, Direction } from "@/lib/types";
import {
  DirectionList, HealthChip, RangeTabs, RefreshLink, Section, SeverityCounts, SeverityIcon, Skeleton, StatTile,
} from "@/components/ui";

export default function OverviewPage(props: PageProps<"/">) {
  return (
    <Suspense fallback={<Skeleton />}>
      <Overview searchParams={props.searchParams} />
    </Suspense>
  );
}

/** Totals are only added up within one currency. */
function sumMoney(reports: ClientReport[], f: (r: ClientReport) => number): string {
  const by = new Map<string, number>();
  for (const r of reports) {
    const c = r.client.currency ?? "GBP";
    by.set(c, (by.get(c) ?? 0) + f(r));
  }
  // A currency with nothing in it (a client not connected yet) would only add "+ €0".
  const parts = [...by].filter(([, v]) => v !== 0);
  return (parts.length ? parts : [...by].slice(0, 1)).map(([c, v]) => money(v, c)).join(" + ");
}

async function Overview({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const sp = await searchParams;
  await connection();
  const key = parseRangeKey(sp.range);
  const reports = await getAllReports(key, sp.fresh === "1");
  if (!reports.length) {
    return <p className="text-sm text-ink-2">No clients yet. <Link href="/settings/clients/new" className="underline">Add one in Settings</Link>.</p>;
  }
  const range = reports[0].range;

  const sum = (f: (r: ClientReport) => number) => reports.reduce((s, r) => s + f(r), 0);
  const currencies = new Set(reports.map((r) => r.client.currency ?? "GBP"));
  const currency = currencies.size === 1 ? [...currencies][0] : null;
  const spend = sum((r) => r.totals.spend);
  const prevSpend = sum((r) => r.prevTotals.spend);
  const leads = sum((r) => r.totals.ghlLeads);
  const prevLeads = sum((r) => r.prevTotals.ghlLeads);
  const paid = sum((r) => r.totals.paidLeads);
  const prevPaid = sum((r) => r.prevTotals.paidLeads);
  const booked = sum((r) => r.totals.booked);
  const prevBooked = sum((r) => r.prevTotals.booked);
  const tracksBookings = reports.some((r) => r.bookingTracked);
  const fetchedAt = reports.map((r) => r.fetchedAt).filter((t): t is number => t != null);

  const todos = await getTodos();
  const isOpen = (d: Direction) => !todoFor(todos, d).hidden;
  const all = mergeConnectionErrors(reports.flatMap((r) => r.directions));
  const critical = all.filter((d) => d.severity === "critical" && isOpen(d)).length;
  // Hidden (done/snoozed) items are tucked away by DirectionList; it shows the top 10 open ones.
  const top: Direction[] = all.filter((d) => d.severity !== "info").sort(byPriority);

  const demo = reports.some((r) => r.client.demo);

  // Daily totals across clients, complete days only.
  const today = todayLocal();
  const byDate = new Map<string, { spend: number; leads: number }>();
  for (const r of reports) {
    for (const d of r.daily) {
      if (d.date >= today) continue;
      const t = byDate.get(d.date) ?? { spend: 0, leads: 0 };
      t.spend += d.metaSpend + d.googleSpend;
      t.leads += d.metaLeads + d.googleLeads + d.otherLeads;
      byDate.set(d.date, t);
    }
  }
  const days = [...byDate.keys()].sort();
  const dailySpend = days.map((d) => byDate.get(d)!.spend);
  const dailyLeads = days.map((d) => byDate.get(d)!.leads);

  // Who's working their leads: always the last 7 days, most leads left without a reply first.
  const week = key === "7d" ? reports : await getAllReports("7d", sp.fresh === "1");
  const weekBySlug = new Map(week.map((r) => [r.client.slug, r]));
  // Clients without GHL can't be measured: one line for them, not a row of zeros each.
  const measured = (r: ClientReport) => !!r.speed || r.sources.ghl.state === "live" || r.sources.ghl.state === "demo";
  const handling = week
    .filter(measured)
    .map((r) => ({ r, w: leadWork(r) }))
    .sort((a, b) => b.w.noReply - a.w.noReply || b.w.waiting - a.w.waiting);
  const unmeasured = week.filter((r) => !measured(r));

  return (
    <div className="space-y-5" data-range={key} data-range-content="">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">All clients</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            {prettyDate(range.since)} – {prettyDate(range.until)} · {reports.length} clients ·{" "}
            {critical ? `${critical} things to fix now` : "nothing urgent"}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <RefreshLink basePath="/" range={key} fetchedAt={fetchedAt.length ? Math.min(...fetchedAt) : undefined} />
          <RangeTabs current={key} basePath="/" />
        </div>
      </div>

      <Suspense fallback={<div className="h-[118px] animate-pulse rounded-xl bg-line" aria-busy="true" aria-label="Loading today" />}>
        <TodayStrip />
      </Suspense>

      {demo && (
        <p className="rounded-lg border border-line bg-surface px-4 py-2.5 text-xs text-ink-2">
          Showing <strong className="text-ink">sample data</strong> for demo clients. Connect Meta, Google Ads and GHL and add
          real clients in{" "}
          <Link href="/settings" className="font-medium text-ink underline underline-offset-2">Settings</Link>.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile
          label="Ad spend"
          value={sumMoney(reports, (r) => r.totals.spend)}
          delta={currency ? change(spend, prevSpend) : null}
          upIsGood={null}
          trend={currency ? { values: dailySpend, dates: days, format: "money", currency, label: "Daily ad spend, all clients" } : undefined}
          sub="Meta + Google, where connected"
        />
        <StatTile
          label="Leads in GHL"
          value={num(leads)}
          delta={change(leads, prevLeads)}
          trend={{ values: dailyLeads, dates: days, format: "count", label: "Daily leads in GHL, all clients" }}
          sub={`${num(paid)} from paid ads${(() => {
            const d = change(paid, prevPaid);
            return d == null || !prevPaid ? "" : ` (${d >= 0 ? "▲" : "▼"}${pct(Math.abs(d))})`;
          })()}`}
        />
        <StatTile
          label="True CPL"
          value={currency ? money(ratio(spend, paid), currency) : "–"}
          delta={currency ? change(ratio(spend, paid), ratio(prevSpend, prevPaid)) : null}
          upIsGood={false}
          sub={currency ? "Spend ÷ paid leads in GHL" : "Mixed currencies: see each client"}
        />
        <StatTile
          label="Booked"
          value={tracksBookings ? num(booked) : "–"}
          delta={tracksBookings ? change(booked, prevBooked) : null}
          sub={tracksBookings ? `${pct(ratio(booked, leads))} of leads` : "No GHL calendar bookings"}
        />
        <StatTile label="Won revenue" value={sumMoney(reports, (r) => r.totals.revenue)} sub={`From leads in this period, so far · ${sumMoney(reports, (r) => r.totals.paidRevenue)} from paid ads`} />
      </div>

      <Section
        title="Who's working their leads?"
        sub="Last 7 days. Leads with no reply, or not booked in yet, are waiting on the client."
        right={<ReplyLegend />}
      >
        <ul className="divide-y divide-line">
          {handling.map(({ r, w }) => (
            <li key={r.client.slug} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[160px_minmax(0,1fr)_repeat(3,76px)_128px]">
              <Link href={`/clients/${r.client.slug}?range=${key}`} className="truncate text-sm font-semibold underline-offset-2 hover:underline">
                {r.client.name}
              </Link>
              <div className="order-last col-span-2 md:order-none md:col-span-1">
                {r.speed ? <ReplySplit speed={r.speed} height={10} /> : <span className="text-xs text-ink-2">{r.speedStatus.message ?? "No reply data yet"}</span>}
              </div>
              <Count label="No reply" value={w.noReply} bad={w.noReply > 0} className="hidden md:flex" />
              <Count label="Waiting" value={w.waiting} className="hidden md:flex" />
              <div className="hidden flex-col gap-1 md:flex">
                <span className="text-xs text-ink-2">In 5 min</span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold">
                  <ToneIcon tone={within5Tone(w.within5)} />
                  {pct(w.within5)}
                </span>
              </div>
              <Link href={`/clients/${r.client.slug}?range=${key}#bump`} className={`btn justify-self-end ${w.waiting ? "" : "text-ink-2"}`}>
                {w.waiting ? `Bump · ${w.waiting}` : "Say well done"}
              </Link>
            </li>
          ))}
        </ul>
        {!handling.length && <p className="px-4 py-4 text-sm text-ink-2">Connect GHL for a client to see how fast their leads get a reply.</p>}
        {unmeasured.length > 0 && (
          <p className="border-t border-line px-4 py-2.5 text-xs text-ink-2">
            Not measured: {unmeasured.map((r) => r.client.name).join(", ")}. Their GHL isn&apos;t connected
            {unmeasured.some((r) => r.sources.ghl.state === "error") ? " or is failing" : ""}:{" "}
            <Link href="/settings" className="underline underline-offset-2 hover:text-ink">
              check Settings
            </Link>
            .
          </p>
        )}
      </Section>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {reports.map((r) => (
          <ClientCard key={r.client.slug} r={r} week={weekBySlug.get(r.client.slug) ?? r} range={key} open={r.directions.filter(isOpen)} />
        ))}
      </div>

      <details className="card overflow-hidden">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold hover:bg-hover">All clients as a table</summary>
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Client</th>
                <th>Status</th>
                <th className="num">Spend</th>
                <th className="num">Leads in GHL</th>
                <th className="num">True CPL</th>
                <th className="num">Target</th>
                <th className="num">Booked</th>
                <th className="num">Show rate</th>
                <th className="num" title="Won revenue from paid leads ÷ ad spend (organic left out)">Paid ROAS</th>
                <th>Directions</th>
                <th>Top priority</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => {
                const t = r.totals;
                const over = t.cpl != null && t.cpl > r.client.targets.cpl;
                const open = r.directions.filter(isOpen);
                const first = open[0];
                return (
                  <tr key={r.client.slug}>
                    <td>
                      <Link href={`/clients/${r.client.slug}?range=${key}`} className="font-medium underline-offset-2 hover:underline">
                        {r.client.name}
                      </Link>
                    </td>
                    <td><HealthChip health={r.health} /></td>
                    <td className="num">{money(t.spend, r.client.currency)}</td>
                    <td className="num">{num(t.ghlLeads)}</td>
                    <td className="num">
                      <span className="inline-flex items-center justify-end gap-1.5">
                        {t.cpl != null && <SeverityIcon severity={over ? "warning" : "good"} size={12} />}
                        <span className="font-medium">{money(t.cpl, r.client.currency)}</span>
                        {t.cpl != null && <span className="sr-only">{over ? "over target" : "on target"}</span>}
                      </span>
                    </td>
                    <td className="num text-ink-2">{money(r.client.targets.cpl, r.client.currency)}</td>
                    <td className="num">{pct(t.bookingRate)}</td>
                    <td className="num">{pct(t.showRate)}</td>
                    <td className="num">{t.roas != null ? `${num(t.roas, 1)}×` : "–"}</td>
                    <td><SeverityCounts directions={open} /></td>
                    <td className="max-w-[300px] truncate text-ink-2" title={first?.title}>{first?.title ?? "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>

      <Section title="Today's priorities" sub="The most important directions across every client, worst first.">
        <DirectionList directions={top} showClient todos={todos} limit={10} />
      </Section>
    </div>
  );
}

function Count({ label, value, bad, className = "" }: { label: string; value: number; bad?: boolean; className?: string }) {
  return (
    <div className={`flex-col gap-1 ${className}`}>
      <span className="text-xs text-ink-2">{label}</span>
      <span className={`inline-flex items-center gap-1 text-sm font-semibold ${bad ? "text-bad-text" : ""}`}>
        {bad && <SeverityIcon severity="critical" size={12} />}
        {num(value)}
      </span>
    </div>
  );
}

function ClientCard({ r, week, range, open }: { r: ClientReport; week: ClientReport; range: string; open: Direction[] }) {
  const t = r.totals;
  const c = r.client.currency ?? "GBP";
  const today = todayLocal();
  const days = r.daily.filter((d) => d.date < today);
  const first = open.find((d) => d.severity !== "info");
  const w = leadWork(week);
  const { off, budget } = planOn(r.plans, todayLocal());
  const plan = off ?? budget;
  return (
    <div className="card flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <Link href={`/clients/${r.client.slug}?range=${range}`} className="truncate text-base font-semibold underline-offset-2 hover:underline">
          {r.client.name}
        </Link>
        <HealthChip health={r.health} />
      </div>
      {plan && (
        <Link href={`/clients/${r.client.slug}#plans`} className="-mt-1 text-xs text-ink-2 hover:text-ink hover:underline">
          🗓️ {planLabel(plan, todayLocal())}
        </Link>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-xs text-ink-2">Leads</div>
          <div className="text-2xl font-semibold tracking-tight">{num(t.ghlLeads)}</div>
          <Sparkline values={days.map((d) => d.metaLeads + d.googleLeads + d.otherLeads)} dates={days.map((d) => d.date)} format="count" label={`${r.client.name} daily leads`} />
        </div>
        <div>
          <div className="text-xs text-ink-2">Spend</div>
          <div className="text-2xl font-semibold tracking-tight">{money(t.spend, c)}</div>
          <Sparkline values={days.map((d) => d.metaSpend + d.googleSpend)} dates={days.map((d) => d.date)} format="money" currency={c} label={`${r.client.name} daily spend`} />
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-ink-2">True CPL</span>
          <span className="inline-flex items-center gap-1">
            <ToneIcon tone={cplTone(t.cpl, r.client.targets.cpl)} />
            <strong className="text-sm">{money(t.cpl, c)}</strong> <span className="text-ink-2">/ {money(r.client.targets.cpl, c)} target</span>
          </span>
        </div>
        <CplMeter cpl={t.cpl} target={r.client.targets.cpl} label={`${r.client.name} cost per lead against target`} />
      </div>
      {week.speed && (
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-ink-2">Answered in 5 min <span className="text-ink-2">(7 days)</span></span>
            <span className="inline-flex items-center gap-1">
              {within5Tone(w.within5) !== "neutral" && <SeverityIcon severity={within5Tone(w.within5) as "good" | "warning" | "critical"} size={12} />}
              <strong className="text-sm">{pct(w.within5)}</strong> <span className="text-ink-2">· {num(w.noReply)} no reply</span>
            </span>
          </div>
          <Meter value={w.within5} tone={within5Tone(w.within5)} mark={0.8} label={`${r.client.name} leads answered within 5 minutes`} height={6} />
        </div>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3 text-xs">
        <span className="min-w-0 truncate text-ink-2" title={first?.title}>{first ? first.title : "Nothing urgent"}</span>
        <SeverityCounts directions={open} />
      </div>
    </div>
  );
}

/** The overview's Today card: what needs doing today, with a way into the Today page. */
async function TodayStrip() {
  const t = await getToday();
  const fixNow = t.openTodos.filter((d) => d.severity === "critical").length;
  const short = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  const items: { href: string; label: string; value: number; sub: string; tone?: "critical" | "warning" }[] = [
    { href: "/today#todo", label: "To do", value: t.openTodos.length, sub: fixNow ? `${fixNow} to fix now` : "nothing urgent", tone: fixNow ? "critical" : undefined },
    { href: "/today#ads", label: "Ad calls", value: t.toDecide.length, sub: `${t.calls.length} campaigns running`, tone: t.toDecide.some((x) => x.call === "pause") ? "critical" : t.toDecide.length ? "warning" : undefined },
    { href: "/today#updates", label: "Client updates due", value: t.due.length, sub: `${t.updates.filter((u) => u.sentToday).length} sent today`, tone: t.due.length ? "warning" : undefined },
    {
      href: "/today#launch",
      label: t.isFriday ? "New ads today" : t.afterFriday ? "New ads this week" : `New ads ${short(t.friday)}`,
      value: t.toLaunch.length,
      sub: t.toLaunch.length ? "still to launch" : "all launched",
      tone: t.toLaunch.length && (t.isFriday || t.afterFriday) ? "warning" : undefined,
    },
  ];
  const next = t.openTodos.slice(0, 3);
  return (
    <section className="card overflow-hidden" aria-labelledby="today-strip">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <h2 id="today-strip" className="text-sm font-semibold">
          Today <span className="font-normal text-ink-2">· {new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${t.today}T12:00:00Z`))}</span>
        </h2>
        <Link href="/today" className="text-sm font-medium underline-offset-2 hover:underline">Open Today →</Link>
      </div>
      <div className="grid grid-cols-2 divide-line md:grid-cols-4 md:divide-x">
        {items.map((i) => (
          <Link key={i.href} href={i.href} className="block px-4 py-3 hover:bg-hover">
            <div className="text-xs text-ink-2">{i.label}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xl font-semibold tracking-tight">
              {i.tone && <SeverityIcon severity={i.tone} size={14} />}
              {num(i.value)}
            </div>
            <div className="text-xs text-ink-2">{i.sub}</div>
          </Link>
        ))}
      </div>
      {next.length > 0 && (
        <ol className="border-t border-line px-4 py-2 text-sm">
          {next.map((d) => (
            <li key={d.id + (d.clientSlug ?? "")} className="flex items-start gap-2 py-1">
              <span className="mt-0.5 shrink-0"><SeverityIcon severity={d.severity} size={14} /></span>
              <span className="min-w-0">
                <span className="font-semibold">{(d.clients ?? [{ name: d.clientName }]).map((c) => c.name).join(", ")}: </span>
                {d.title}
                <span className="hidden text-ink-2 md:inline"> · {firstStep(d)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
