import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAllReports } from "@/lib/data";
import { parseRangeKey, prettyDate } from "@/lib/dates";
import { change, money, num, pct, ratio } from "@/lib/format";
import type { Direction } from "@/lib/types";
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

async function Overview({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const sp = await searchParams;
  await connection();
  const key = parseRangeKey(sp.range);
  const reports = await getAllReports(key, sp.fresh === "1");
  if (!reports.length) {
    return <p className="text-sm text-ink-2">No clients yet. <Link href="/settings/clients/new" className="underline">Add one in Settings</Link>.</p>;
  }
  const range = reports[0].range;

  const sum = (f: (r: (typeof reports)[number]) => number) => reports.reduce((s, r) => s + f(r), 0);
  const paidLeads = (t: { spend: number; cpl: number | null }) => (t.cpl ? t.spend / t.cpl : 0);
  const spend = sum((r) => r.totals.spend);
  const prevSpend = sum((r) => r.prevTotals.spend);
  const leads = sum((r) => r.totals.ghlLeads);
  const prevLeads = sum((r) => r.prevTotals.ghlLeads);
  const paid = sum((r) => paidLeads(r.totals));
  const prevPaid = sum((r) => paidLeads(r.prevTotals));
  const booked = sum((r) => r.totals.booked);
  const prevBooked = sum((r) => r.prevTotals.booked);
  const revenue = sum((r) => r.totals.revenue);
  const critical = sum((r) => r.directions.filter((d) => d.severity === "critical").length);

  const top: Direction[] = reports
    .flatMap((r) => r.directions)
    .filter((d) => d.severity !== "info")
    .sort((a, b) => SEV[a.severity] - SEV[b.severity] || (b.impact ?? 0) - (a.impact ?? 0))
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
          <RefreshLink basePath="/" range={key} />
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
        <StatTile label="Ad spend" value={money(spend)} delta={change(spend, prevSpend)} upIsGood={null} sub="Meta + Google" />
        <StatTile label="Leads in GHL" value={num(leads)} delta={change(leads, prevLeads)} sub={`${num(paid)} from paid ads`} />
        <StatTile
          label="True CPL"
          value={money(ratio(spend, paid))}
          delta={change(ratio(spend, paid), ratio(prevSpend, prevPaid))}
          upIsGood={false}
          sub="Spend ÷ paid leads in GHL"
        />
        <StatTile label="Booked" value={num(booked)} delta={change(booked, prevBooked)} sub={`${pct(ratio(booked, leads))} of leads`} />
        <StatTile label="Won revenue" value={money(revenue)} sub="From leads in this period, so far" />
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
                        <SeverityIcon severity={over ? "warning" : "good"} size={12} />
                        <span className="font-medium">{money(t.cpl, r.client.currency)}</span>
                        <span className="sr-only">{over ? "over target" : "on target"}</span>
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
