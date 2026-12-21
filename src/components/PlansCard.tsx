"use client";

import { useState, useTransition } from "react";
import { addPlan, deletePlan, endPlan } from "@/app/plan-actions";
import { planLabel, relevantPlans, type Plan, type PlanKind } from "@/lib/plans-shared";

/**
 * Planned changes for one client: what's running now, what's coming, what just ended, and a
 * short form to log a new one ("Ads off, back on 4 Jan · Christmas").
 */
export function PlansCard({ slug, plans, today }: { slug: string; plans: Plan[]; today: string }) {
  const { now, next, past } = relevantPlans(plans, today);
  const [open, setOpen] = useState(false);
  const empty = !now.length && !next.length && !past.length;
  return (
    <div>
      {empty && !open && <p className="px-4 pt-3 text-sm text-ink-2">Nothing planned. Log ads going off, a lower budget or a note, so Pulse doesn&apos;t read it as a problem.</p>}
      {(now.length > 0 || next.length > 0 || past.length > 0) && (
        <ul className="divide-y divide-line">
          {[...now.map((p) => ["Now", p] as const), ...next.map((p) => ["Coming up", p] as const), ...past.map((p) => ["Ended", p] as const)].map(([when, p]) => (
            <PlanRow key={p.id} slug={slug} plan={p} when={when} today={today} />
          ))}
        </ul>
      )}
      <div className="px-4 py-3">
        {open ? <PlanForm slug={slug} today={today} onDone={() => setOpen(false)} /> : (
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Log a planned change
          </button>
        )}
      </div>
    </div>
  );
}

function PlanRow({ slug, plan, when, today }: { slug: string; plan: Plan; when: "Now" | "Coming up" | "Ended"; today: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const run = (f: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      const r = await f();
      setError(r.ok ? undefined : r.message);
    });
  return (
    <li className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 ${when === "Ended" ? "opacity-60" : ""}`}>
      <div className="min-w-0">
        <span className="mr-2 inline-block rounded-full border border-line px-2 py-px text-[11px] font-medium text-ink-2">{when}</span>
        <span className="text-sm font-medium">{planLabel(plan, today)}</span>
        {error && <span className="block text-xs text-bad-text">{error}</span>}
      </div>
      <span className="flex gap-1.5">
        {when === "Now" && plan.until !== today && (
          <button type="button" className="btn text-xs" disabled={pending} onClick={() => run(() => endPlan(slug, plan.id))} title="Back to normal from tomorrow">
            End today
          </button>
        )}
        {when !== "Ended" && (
          <button type="button" className="btn text-xs text-ink-2" disabled={pending} onClick={() => confirm("Delete this planned change?") && run(() => deletePlan(slug, plan.id))}>
            Delete
          </button>
        )}
      </span>
    </li>
  );
}

function PlanForm({ slug, today, onDone }: { slug: string; today: string; onDone: () => void }) {
  const [kind, setKind] = useState<PlanKind>("budget");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const submit = (fd: FormData) =>
    start(async () => {
      const r = await addPlan(slug, {
        kind,
        from: String(fd.get("from") ?? ""),
        back: String(fd.get("back") ?? "") || undefined,
        pct: kind === "budget" ? Number(fd.get("pct")) : undefined,
        note: String(fd.get("note") ?? ""),
      });
      if (r.ok) onDone();
      else setError(r.message);
    });
  return (
    <form action={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`plan-kind-${slug}`} className="text-xs font-medium">What&apos;s changing</label>
          <select id={`plan-kind-${slug}`} value={kind} onChange={(e) => setKind(e.target.value as PlanKind)} className="input">
            <option value="budget">Lower budget</option>
            <option value="off">Ads off</option>
            <option value="note">Just a note</option>
          </select>
        </div>
        {kind === "budget" ? (
          <div className="space-y-1">
            <label htmlFor={`plan-pct-${slug}`} className="text-xs font-medium">Budget, % of normal</label>
            <input id={`plan-pct-${slug}`} name="pct" type="number" min={1} max={99} defaultValue={50} required className="input" />
          </div>
        ) : (
          <div />
        )}
        <div className="space-y-1">
          <label htmlFor={`plan-from-${slug}`} className="text-xs font-medium">From</label>
          <input id={`plan-from-${slug}`} name="from" type="date" defaultValue={today} required className="input" />
        </div>
        <div className="space-y-1">
          <label htmlFor={`plan-back-${slug}`} className="text-xs font-medium">Back to normal on</label>
          <input id={`plan-back-${slug}`} name="back" type="date" min={today} className="input" />
          <p className="text-xs text-ink-2">Leave empty if you don&apos;t know yet.</p>
        </div>
      </div>
      <div className="space-y-1">
        <label htmlFor={`plan-note-${slug}`} className="text-xs font-medium">{kind === "note" ? "Note" : "Why (optional)"}</label>
        <input id={`plan-note-${slug}`} name="note" maxLength={120} required={kind === "note"} placeholder={kind === "note" ? "New offer live from Monday" : "Christmas"} className="input" />
        <p className="text-xs text-ink-2">Shown to the team, and in client updates as &ldquo;for {kind === "note" ? "…" : "Christmas"}&rdquo;.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" disabled={pending}>Save</button>
        <button type="button" className="btn" onClick={onDone} disabled={pending}>Cancel</button>
        {error && <span className="text-xs text-bad-text">{error}</span>}
      </div>
    </form>
  );
}
