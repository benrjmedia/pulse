import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAllReports } from "@/lib/data";
import { parseRangeKey, prettyDate } from "@/lib/dates";
import { change, money, num, pct, ratio } from "@/lib/format";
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

const SEV = { critical: 0, warning: 1, opportunity: 2, info: 3 } as const;

/** The same broken connection on several clients (one shared token) is one job, not several. */
function mergeConnectionErrors(directions: Direction[]): Direction[] {
  const out: Direction[] = [];
  const groups = new Map<string, Direction & { clients: { slug: string; name: string }[] }>();
  for (const d of directions) {
    if (!d.id.startsWith("source-")) {
      out.push(d);
      continue;
    }
    const key = `${d.id}|${d.why}`;
    const g = groups.get(key);
    if (g) g.clients.push({ slug: d.clientSlug, name: d.clientName });
    else {
      const first = { ...d, clients: [{ slug: d.clientSlug, name: d.clientName }] };
      groups.set(key, first);
      out.push(first);
    }
  }
  for (const g of groups.values()) if (g.clients.length > 1) g.title = `${g.title} for ${g.clients.length} clients`;
  return out;
}

/** Totals are only added up within one currency. */
function sumMoney(reports: ClientReport[], f: (r: ClientReport) => number): string {
  const by = new Map<string, number>();
  for (const r of reports) {
    const c = r.client.currency ?? "GBP";
    by.set(c, (by.get(c) ?? 0) + f(r));
  }
  return [...by].map(([c, v]) => money(v, c)).join(" + ");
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

  const all = mergeConnectionErrors(reports.flatMap((r) => r.directions));
  const critical = all.filter((d) => d.severity === "critical").length;
  const top: Direction[] = all
    .filter((d) => d.severity !== "info")
    .sort((a, b) =>
      SEV[a.severity] - SEV[b.severity] ||
      // a broken connection makes every other number wrong, so it goes first
      Number(b.id.startsWith("source-")) - Number(a.id.startsWith("source-")) ||
      (b.impact ?? 0) - (a.impact ?? 0))
    .slice(0, 10);

  const demo = reports.some((r) => r.client.demo);

  return (
    <div className="space-y-5">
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
          sub="Meta + Google, where connected"
        />
        <StatTile label="Leads in GHL" value={num(leads)} delta={change(leads, prevLeads)} sub={`${num(paid)} from paid ads`} />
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
        <StatTile label="Won revenue" value={sumMoney(reports, (r) => r.totals.revenue)} sub="From leads in this period, so far" />
      </div>

      <Section title="Clients" sub="True CPL uses leads that actually reached GHL, not what the ad platforms report.">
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
                <th className="num">ROAS</th>
                <th>Directions</th>
                <th>Top priority</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => {
                const t = r.totals;
                const over = t.cpl != null && t.cpl > r.client.targets.cpl;
                const first = r.directions[0];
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
                    <td><SeverityCounts directions={r.directions} /></td>
                    <td className="max-w-[300px] truncate text-ink-2" title={first?.title}>{first?.title ?? "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Today's priorities" sub="The most important directions across every client, worst first.">
        <DirectionList directions={top} showClient />
      </Section>
    </div>
  );
}
