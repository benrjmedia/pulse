/**
 * The "what do we do about it" layer. Plain rules with numbers in them, so anyone on
 * the team can see why a direction appeared. Tune thresholds here.
 */
import { addDays, daysInMonth, todayLocal } from "./dates";
import { budgetShare, planLabel, planOn } from "./plans-shared";
import { change, mins, money, num, pct, ratio, shortDate } from "./format";
import type { ClientReport, Direction, Severity } from "./types";

type ReportBase = Omit<ClientReport, "directions" | "health">;

const ORDER: Record<Severity, number> = { critical: 0, warning: 1, opportunity: 2, info: 3 };
const NAMES = { meta: "Meta", google: "Google", ghl: "GoHighLevel" } as const;

export function buildDirections(r: ReportBase): Direction[] {
  const out: Direction[] = [];
  const { client, totals: T, range } = r;
  const today = todayLocal();
  const m = (v: number | null | undefined) => money(v, client.currency ?? "GBP");
  const target = client.targets.cpl;
  const perMonth = 30 / range.days;
  const add = (d: Omit<Direction, "clientSlug" | "clientName">) =>
    out.push({ ...d, clientSlug: client.slug, clientName: client.name });
  // Ad advice only makes sense for what's running now.
  const anyRunning = r.adsRunning.meta || r.adsRunning.google;
  const adsConnected = (["meta", "google"] as const).filter((p) => r.sources[p].state === "live" || r.sources[p].state === "demo");

  // ---- broken connections first: every other number is wrong without them
  for (const key of ["meta", "google", "ghl"] as const) {
    const s = r.sources[key];
    if (s.state === "error") {
      add({
        id: `source-${key}`,
        severity: "critical",
        area: "Ops",
        title: `${NAMES[key]} connection is failing`,
        why: s.message ?? "Unknown error",
        action: `Open Settings and use Test connection to see what's wrong with the ${NAMES[key]} token or account access. Until it's fixed, ${NAMES[key]} data is missing from everything on this page.`,
      });
    }
  }

  const states = Object.values(r.sources).map((s) => s.state);
  if (states.every((s) => s === "off")) {
    add({
      id: "not-connected",
      severity: "warning",
      area: "Ops",
      title: "No data sources connected yet",
      why: "This client has no working Meta, Google or GHL connection, so every number here is empty.",
      action: "Open Settings, add the Meta and Google Ads tokens, then edit this client to add its ad account IDs, GHL location ID and GHL token. Use Test connections to check each one.",
    });
  }

  if (adsConnected.length && !anyRunning) {
    add({
      id: "ads-off",
      severity: "info",
      area: "Ads",
      title: "No ads running right now",
      why: `Every ${adsConnected.map((p) => NAMES[p]).join(" and ")} campaign is paused or hasn't spent in the last 3 days. The numbers on this page are from when they ran, so ad advice (pause, scale, budgets) is switched off until a campaign is back on.`,
      action: "Nothing to do if the ads are meant to be off. If they should be running, check the campaigns, ad sets and billing in the ad account.",
    });
  }

  // ---- tracking: platform-reported leads vs what actually landed in GHL
  for (const ch of r.channels) {
    if (ch.channel === "other" || ch.platformLeads < 8 || ch.matchRate == null || ch.matchRate >= 0.75) continue;
    if (r.sources.ghl.state !== "live" && r.sources.ghl.state !== "demo") continue;
    const name = NAMES[ch.channel];
    const live = r.adsRunning[ch.channel];
    add({
      id: `tracking-${ch.channel}`,
      // Still worth fixing with the ads off, but not urgent until they're back on.
      severity: !live ? "info" : ch.matchRate < 0.5 ? "critical" : "warning",
      area: "Tracking",
      title: `${name} claims ${num(ch.platformLeads)} leads, GHL only got ${ch.ghlLeads}`,
      why:
        `${pct(1 - ch.matchRate)} of the leads ${name} reports never show up in GHL as ${name} leads. ` +
        `They're either not reaching GHL or arriving without source data` +
        (r.unattributedLeads ? ` (${r.unattributedLeads} leads this period have no source at all)` : "") +
        `. Real CPL is ${m(ch.cpl)}, not the ${m(ratio(ch.spend, ch.platformLeads))} ${name} shows.` +
        (live ? "" : ` ${name} ads are off now: fix this before they go back on.`),
      action:
        ch.channel === "meta"
          ? "In GHL › Settings › Integrations › Facebook, check every live lead form is connected. Add utm_source=facebook&utm_campaign={{campaign.id}} to every ad URL. Then submit a test lead and confirm it lands in GHL with the right source."
          : "Check the Google Ads conversion actions only count real form fills and calls (not page views), with counting set to \"One\", and that auto-tagging is on so GHL captures the gclid.",
      impact: (ch.platformLeads - ch.ghlLeads) * target * perMonth,
    });
  }

  // ---- campaign-level calls
  // Where spare budget should go: cheapest on-target campaign that can actually absorb
  // more (brand search can't, and neither can a Meta audience that's already saturated).
  const best = r.campaigns
    .filter((c) => c.running && c.cpl != null && c.cpl <= target && c.spend > 0 && !/brand/i.test(c.name))
    .filter((c) => (c.platform === "google" ? (c.budgetLostIS ?? 0) >= 0.1 : (c.frequency ?? 0) < 2.5))
    .sort((a, b) => (a.cpl ?? 0) - (b.cpl ?? 0))[0];

  for (const c of r.campaigns) {
    // Paused or stopped campaigns: nothing to pause, cut, scale or refresh.
    if (c.spend <= 0 || !c.running) continue;
    const plat = NAMES[c.platform];
    const leads = c.cplBasis === "ghl" ? c.ghlLeads : c.platformLeads;
    const leadWord = c.cplBasis === "ghl" ? "GHL leads" : "leads";
    const budget = c.dailyBudget ? `${m(c.dailyBudget)}/day` : "its budget";
    const isPmax = /pmax|performance max/i.test(c.name);
    let flagged = false;

    if (leads === 0 && c.spend >= 2 * target) {
      flagged = true;
      add({
        id: `zero-${c.id}`,
        severity: "critical",
        area: "Ads",
        title: `Pause "${c.name}": ${m(c.spend)} spent, 0 leads`,
        why: `This ${plat} campaign has spent ${(c.spend / target).toFixed(1)}× your ${m(target)} target CPL without a single lead${c.ctr != null ? `. Link CTR is ${pct(c.ctr, 2)}` : ""}.`,
        action: `Pause it today${best && best.id !== c.id ? ` and move ${budget} to "${best.name}" (CPL ${m(best.cpl)})` : ""}. If you want to keep testing the offer, relaunch with 3 new creatives and an instant form.`,
        impact: c.spend * perMonth,
      });
    } else if (c.cpl != null && c.cpl > 1.5 * target && c.spend >= 3 * target) {
      flagged = true;
      add({
        id: `highcpl-${c.id}`,
        severity: "warning",
        area: "Ads",
        title: `Cut back "${c.name}": CPL ${m(c.cpl)} vs ${m(target)} target`,
        why: `${num(leads)} ${leadWord} from ${m(c.spend)} on ${plat}. That's ${pct(c.cpl / target - 1)} over target.`,
        action: c.platform === "meta" && (c.frequency ?? 0) >= 3
          ? `Frequency is ${num(c.frequency, 1)}, so the audience is tired of these ads. Launch 2–3 new creatives (new hook, new first 3 seconds, a different offer angle), pause the weakest ads, and cut budget 30% until CPL is back under ${m(target)}.`
          : isPmax
          ? "Add brand exclusions and negative keywords, check the search terms insights and pause weak asset groups. PMax often takes credit for brand searches and junk conversions. Cut budget 30% until CPL is under target."
          : c.platform === "google"
            ? "Cut budget 30%. In the search terms report, add negatives for irrelevant searches and pause keywords that spent over 2× target CPL with no leads."
            : "Cut budget 30% and replace the lowest-CTR ads with 2–3 new hooks. Check the audience isn't too broad and the form isn't too long.",
        impact: (c.cpl - target) * leads * perMonth,
      });
    } else if (c.cpl != null && c.cpl <= 0.75 * target && leads >= 6 && c.spend >= 3 * target) {
      const perDay = leads / range.days;
      if (c.platform === "google" && (c.budgetLostIS ?? 0) >= 0.15) {
        const extra = Math.round(perDay * 0.25 * 30);
        add({
          id: `scale-${c.id}`,
          severity: "opportunity",
          area: "Ads",
          title: `Scale "${c.name}": CPL ${m(c.cpl)}, losing ${pct(c.budgetLostIS)} of searches to budget`,
          why: `This campaign beats your ${m(target)} target by ${pct(1 - c.cpl / target)} but runs out of budget, so people searching for you see competitors.`,
          action: `Raise the daily budget by 25%${c.dailyBudget ? `, from ${m(c.dailyBudget)} to ${m(c.dailyBudget * 1.25)}` : ""}. If CPL holds, that's about +${extra} leads a month.`,
          impact: extra * target,
        });
      } else if (c.platform === "meta" && (c.frequency ?? 0) < 2.5) {
        const extra = Math.round(perDay * 0.2 * 30);
        add({
          id: `scale-${c.id}`,
          severity: "opportunity",
          area: "Ads",
          title: `Scale "${c.name}": CPL ${m(c.cpl)} vs ${m(target)} target`,
          why: `${num(leads)} ${leadWord} at ${pct(1 - c.cpl / target)} under target, with room left in the audience (frequency ${num(c.frequency, 1)}).`,
          action: `Increase budget by 20%${c.dailyBudget ? ` (${m(c.dailyBudget)} → ${m(c.dailyBudget * 1.2)})` : ""}, then again every 3–4 days while CPL stays under ${m(target)}. Bigger jumps reset learning. About +${extra} leads a month.`,
          impact: extra * target,
        });
      }
    }

    if (c.platform === "meta" && (c.frequency ?? 0) >= 3 && !flagged) {
      flagged = true;
      add({
        id: `fatigue-${c.id}`,
        severity: (c.frequency ?? 0) >= 3.5 ? "warning" : "info",
        area: "Ads",
        title: `Creative fatigue on "${c.name}": frequency ${num(c.frequency, 1)}`,
        why: `The same people have seen these ads ${num(c.frequency, 1)} times on average${c.ctr != null && c.ctr < 0.009 ? `, and link CTR is down at ${pct(c.ctr, 2)}` : ""}. CPL usually climbs from here.`,
        action: "Launch 2–3 new creatives this week: a new hook, new first 3 seconds and a different offer angle. Keep the single best ad and pause the rest.",
        impact: c.spend * 0.2 * perMonth,
      });
    }

    if (!flagged && c.platform === "meta" && c.ctr != null && c.ctr < 0.008 && c.impressions > 5000) {
      add({
        id: `ctr-${c.id}`,
        severity: "warning",
        area: "Ads",
        title: `Weak hook on "${c.name}": link CTR ${pct(c.ctr, 2)}`,
        why: "Under 0.8% means most people scroll past. Meta charges more for ads that don't get clicks.",
        action: "Test new thumbnails, first frames and headlines that lead with the problem and the offer. Aim for link CTR above 1%.",
        impact: c.spend * 0.15 * perMonth,
      });
    }

    if (c.platform === "google" && (c.rankLostIS ?? 0) >= 0.35) {
      add({
        id: `rank-${c.id}`,
        severity: "warning",
        area: "Ads",
        title: `"${c.name}" misses ${pct(c.rankLostIS)} of searches on Ad Rank`,
        why: "Low Quality Score or bids, not budget, keep these ads off the page. Competitors are winning those clicks.",
        action: `Tighten ad groups so ads match the keywords, get ad strength to "Good" or better, add sitelinks and callouts, and check landing-page speed.${c.cpl != null && c.cpl < target ? " CPL is under target, so raise bids or tCPA by 10–15%." : ""}`,
        impact: (c.rankLostIS ?? 0) * c.spend * perMonth,
      });
    }
  }

  // ---- sales: speed to lead
  const bookingTarget = client.targets.bookingRate ?? 0.4;
  const waiting = r.leadsToAction;
  if (waiting.length >= 3) {
    const fresh = waiting.filter((l) => l.ageHours <= 72).length;
    const recent = fresh ? ` (${fresh} came in the last 3 days)` : "";
    add({
      id: "speed-to-lead",
      severity: waiting.length >= 20 || (T.bookingRate != null && T.bookingRate < bookingTarget * 0.75) ? "critical" : "warning",
      area: "Sales",
      title: r.bookingTracked
        ? `${waiting.length} leads from the last 7 days haven't booked: call them today`
        : `${waiting.length} leads from the last 7 days are still at the first stage: call them today`,
      why: r.bookingTracked
        ? `Booking rate is ${pct(T.bookingRate)} vs a ${pct(bookingTarget)} target. ${waiting.length} recent leads ${r.booking.mode === "stage" ? `haven't reached ${r.booking.stage}` : "have no appointment"} and haven't moved past the first stage${recent}. Leads called within 5 minutes book far more often than ones called an hour later.`
        : `${waiting.length} recent leads haven't moved past the first pipeline stage${recent}. Leads contacted within 5 minutes convert far more often than ones contacted an hour later.`,
      action: "Work the call list below, newest first. Then check speed to lead: is the AI agent replying instantly and pushing for the next step? Add a 3-day SMS/WhatsApp follow-up for anyone who goes quiet.",
      impact: waiting.length * target,
    });
  }

  // ---- sales: measured reply times (GHL conversations)
  const sp = r.speed;
  if (sp && sp.leads >= 5) {
    if (sp.noReply >= 2) {
      const share = sp.noReply / sp.leads;
      add({
        id: "no-reply",
        severity: sp.noReply >= 3 || share >= 0.2 ? "critical" : "warning",
        area: "Sales",
        title: `${sp.noReply} of ${sp.leads} leads from the last 7 days never got a reply`,
        why: `No SMS, WhatsApp, call or DM from GHL since they came in: ${pct(share)} of leads since ${shortDate(sp.since)}. Paid leads that nobody answers are pure waste.`,
        action: "Call the leads marked \"No reply\" in the list below today. Then check why they were missed: is the AI agent or the new-lead workflow switched on for every form and channel, and is the WhatsApp/SMS number connected?",
        impact: sp.noReply * target * (30 / 7),
      });
    }
    if (sp.medianMins != null && sp.medianMins > 5) {
      add({
        id: "slow-reply",
        severity: sp.medianMins > 30 ? "critical" : "warning",
        area: "Sales",
        title: `First reply takes ${mins(sp.medianMins)} (median)`,
        why: `${sp.within5 ? `Only ${pct(sp.within5)} of` : "None of the"} leads since ${shortDate(sp.since)} got a reply within 5 minutes. Leads answered in the first 5 minutes book far more often than ones answered an hour later.`,
        action: "Make the first reply instant: an AI agent or a workflow that texts or WhatsApps every new lead the moment they come in, then a call from the team within the hour.",
        impact: sp.leads * (1 - (sp.within5 ?? 0)) * target * 0.2 * (30 / 7),
      });
    }
  }

  // ---- sales: show rate and appointment hygiene
  const pa = r.pastAppointments;
  const resolved = pa.showed + pa.noshow;
  const showTarget = client.targets.showRate ?? 0.65;
  if (resolved >= 5 && T.showRate != null && T.showRate < showTarget) {
    add({
      id: "show-rate",
      severity: T.showRate < showTarget - 0.15 ? "critical" : "warning",
      area: "Sales",
      title: `Show rate is ${pct(T.showRate)}: ${pa.noshow} no-shows`,
      why: `Target is ${pct(showTarget)}. Every no-show is a lead you paid about ${m(T.costPerBooking)} to book.`,
      action: "Send reminders 24 hours and 2 hours before (SMS + WhatsApp) with a one-tap confirm or reschedule link. Call anyone who hasn't confirmed by the morning of the appointment.",
      impact: pa.noshow * (T.costPerBooking ?? target) * perMonth,
    });
  }
  if (pa.unmarked >= 5 && pa.unmarked / (resolved + pa.unmarked) > 0.3) {
    add({
      id: "unmarked-appointments",
      severity: "info",
      area: "Ops",
      title: `${pa.unmarked} past appointments have no outcome marked`,
      why: "Show rate, close rate and ROAS can't be trusted until appointments are marked Showed or No-show.",
      action: "Get the client (or a GHL workflow task) to mark every appointment Showed or No-show on the day. A daily reminder to the owner works well.",
    });
  }

  // ---- sales: stale pipeline
  const stale = r.staleDeals;
  if (stale.length >= 3) {
    const value = stale.reduce((s, d) => s + d.value, 0);
    add({
      id: "stale-pipeline",
      severity: value >= (client.targets.monthlyBudget ?? target * 100) * 3 ? "critical" : "warning",
      area: "Sales",
      title: `${stale.length} deals stuck for 14+ days${value ? `: ${m(value)} in pipeline` : ""}`,
      why: `${r.booking.mode === "stage" && r.booking.stage ? `Deals that reached "${r.booking.stage}" or later` : "Open deals"} that haven't moved stage in two weeks rarely close without a push, and they make the pipeline look healthier than it is.`,
      action: "Go through the stale list below. Call each one, send a check-in with a reason to act now (availability, a price hold), and mark dead deals as Lost.",
      impact: value * 0.15,
    });
  }

  if (r.oldOpenDeals.count >= 10) {
    add({
      id: "old-open-deals",
      severity: "info",
      area: "Sales",
      title: `${num(r.oldOpenDeals.count)} open deals are over 90 days old`,
      why: `They${r.oldOpenDeals.value ? ` add ${m(r.oldOpenDeals.value)} to the pipeline and` : ""} make it look healthier than it is. They're left out of the stuck-deals list.`,
      action: "In GHL › Opportunities, filter by created date older than 90 days and bulk-mark them Lost (or Won if they closed). A monthly tidy-up keeps the pipeline honest.",
    });
  }

  if (r.booking.problem) {
    add({
      id: "booked-stage-missing",
      severity: "warning",
      area: "Tracking",
      title: "The \"counts as booked\" stage can't be found",
      why: r.booking.problem,
      action: "Open Settings, edit this client and pick the stage again under \"Counts as booked when\".",
    });
  }

  if (!r.bookingTracked && T.ghlLeads >= 5) {
    add({
      id: "no-bookings-tracked",
      severity: "info",
      area: "Tracking",
      title: "No calendar bookings in GHL",
      why: "This client has no appointments in GHL calendars for this period, so booked, show rate and cost per booking are shown as –.",
      action: "If a pipeline stage marks a booking (e.g. Booked or Site visit), open Settings, edit this client and choose it under \"Counts as booked when\".",
    });
  }

  // ---- money: ROAS, CPL trend, pacing
  const minRoas = client.targets.minRoas;
  if (anyRunning && minRoas && T.roas != null && range.days >= 14 && T.spend >= 5 * target && T.roas < minRoas) {
    add({
      id: "roas",
      severity: "warning",
      area: "Sales",
      title: `ROAS is ${num(T.roas, 1)}× vs ${minRoas}× target`,
      why: `${m(T.spend)} spent; leads from this period have closed ${m(r.channels.filter((c) => c.channel !== "other").reduce((s, c) => s + c.revenue, 0))} so far. Recent leads may still close.`,
      action: "Steer ads toward higher-value jobs (offer and targeting), tighten qualifying so the team spends time on serious buyers, and cut the highest-CPL campaigns first.",
    });
  }

  // Only compare periods with enough leads on both sides to mean something.
  const enough = anyRunning && T.paidLeads >= 20 && r.prevTotals.paidLeads >= 20;
  const cplChange = enough ? change(T.cpl, r.prevTotals.cpl) : null;
  if (cplChange != null && cplChange > 0.25 && (T.cpl ?? 0) > target * 0.9) {
    add({
      id: "cpl-trend",
      severity: "warning",
      area: "Ads",
      title: `True CPL up ${pct(cplChange)} on the previous ${range.days} days`,
      why: `${m(r.prevTotals.cpl)} → ${m(T.cpl)} per real lead.`,
      action: "Find the campaign that moved most in the table below. On Meta it's usually creative fatigue; on Google, rising CPCs or new competitors. Refresh creatives or move budget to the cheapest campaign.",
      impact: ((T.cpl ?? 0) - (r.prevTotals.cpl ?? 0)) * T.ghlLeads * perMonth,
    });
  } else if (cplChange != null && cplChange < -0.2) {
    add({
      id: "cpl-trend",
      severity: "info",
      area: "Ads",
      title: `True CPL down ${pct(-cplChange)} on the previous ${range.days} days`,
      why: `${m(r.prevTotals.cpl)} → ${m(T.cpl)} per real lead.`,
      action: "Whatever changed is working. Leave it alone and look at scaling the best campaign.",
    });
  }

  const p = r.pacing;
  if (anyRunning && p?.monthlyBudget) {
    const dim = daysInMonth(today);
    // With a planned change, compare with the planned month and today's planned daily budget.
    const budget = p.plannedBudget ?? p.monthlyBudget;
    const allows = (p.monthlyBudget / dim) * budgetShare(r.plans, today);
    const of = p.plannedBudget != null ? `${m(budget)} planned budget` : `${m(budget)} budget`;
    const allowText = p.plannedBudget != null ? `The plan allows ${m(allows)}/day today.` : `The budget allows ${m(allows)}/day.`;
    const share = budget > 0 ? p.projectedMonth / budget : Infinity;
    if (share > 1.1 && p.avgDailySpend > allows) {
      add({
        id: "pacing",
        severity: "warning",
        area: "Ads",
        title: `Overspending: on track for ${m(p.projectedMonth)} vs ${of}`,
        why: `${p.spentSoFar != null ? `${m(p.spentSoFar)} spent so far this month, s` : "S"}pending ${m(p.avgDailySpend)}/day over the last week. ${allowText}`,
        action: `Cut daily spend by about ${m(p.avgDailySpend - allows)} (${pct(1 - 1 / share)}), starting with the highest-CPL campaign.`,
        impact: p.projectedMonth - budget,
      });
    } else if (share < 0.85 && allows > p.avgDailySpend) {
      add({
        id: "pacing",
        severity: "info",
        area: "Ads",
        title: `Underspending: on track for ${m(p.projectedMonth)} of ${of}`,
        why: `${p.spentSoFar != null ? `${m(p.spentSoFar)} spent so far this month, s` : "S"}pending ${m(p.avgDailySpend)}/day over the last week. ${allowText}`,
        action: `There's room for about ${m(allows - p.avgDailySpend)}/day more${best ? `. Put it on "${best.name}" (CPL ${m(best.cpl)})` : ", on the campaign with the best CPL"}.`,
      });
    }
  }

  // ---- data quality
  if (T.ghlLeads >= 10 && r.unattributedLeads / T.ghlLeads > 0.2) {
    add({
      id: "unattributed",
      severity: "info",
      area: "Tracking",
      title: `${pct(r.unattributedLeads / T.ghlLeads)} of leads have no source`,
      why: `${r.unattributedLeads} of ${T.ghlLeads} GHL leads can't be tied to Meta, Google or anything else, so CPL by channel is understated.`,
      action: "Add UTMs everywhere. Meta URL parameters: utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}. Google account-level Final URL suffix: utm_source=google&utm_medium=cpc&utm_campaign={campaignid}. Capture leads with GHL forms so attribution is saved.",
    });
  }

  if (T.spend >= 2 * target && T.ghlLeads === 0 && r.sources.ghl.state === "live") {
    add({
      id: "no-leads",
      severity: anyRunning ? "critical" : "warning",
      area: "Tracking",
      title: `${m(T.spend)} spent and zero leads in GHL`,
      why: "Either the ads aren't producing leads, or leads aren't being created in this GHL sub-account.",
      action: "Submit a test lead from each ad and form right now and check it appears in GHL Contacts. Check the client's GHL location ID in Settings.",
    });
  }

  return planDirections(r, out, today, add, m).sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (b.impact ?? 0) - (a.impact ?? 0));
}

/**
 * Planned changes (ads off, budget at x%): say so, switch off the advice that would undo them,
 * and check they've actually been made in the ad accounts.
 */
function planDirections(
  r: ReportBase,
  out: Direction[],
  today: string,
  add: (d: Omit<Direction, "clientSlug" | "clientName">) => void,
  m: (v: number | null | undefined) => string,
): Direction[] {
  const { off, budget } = planOn(r.plans, today);
  const plan = off ?? budget;
  if (!plan) return out;
  // Advice that fights the plan: more budget, "no ads running", spend/lead drops, pacing.
  const fights = off ? /^(ads-off|no-leads|pacing|cpl-trend|scale-|zero-|fatigue-|ctr-|rank-|highcpl-)/ : /^(scale-|pacing$)/;
  const kept = out.filter((d) => !fights.test(d.id) || (budget && !off && d.id === "pacing" && d.severity === "warning"));
  out.length = 0;
  out.push(...kept);
  add({
    id: "plan",
    severity: "info",
    area: "Ads",
    title: `${planLabel(plan, today)} (planned)`,
    why: off
      ? "Logged as a planned change, so the drop in spend and leads isn't treated as a problem and ad advice is off until then."
      : "Logged as a planned change: pacing is checked against the planned budget and scale advice is off until then.",
    action: "Nothing to do. Leads that still come in need a reply as usual. To change or end it early, use Planned changes on this client's page.",
  });

  // Has it been done? Look at the complete days since the plan started (up to the last 2).
  const days = r.daily.filter((d) => d.date >= plan.from && d.date < today).slice(-2);
  if (!days.length) return out;
  const spend = days.reduce((s, d) => s + d.metaSpend + d.googleSpend, 0) / days.length;
  if (off) {
    if (spend > 5) {
      add({
        id: "plan-check",
        severity: "critical",
        area: "Ads",
        title: `Ads should be off, but ${m(spend)}/day is still being spent`,
        why: `${planLabel(off, today)}. The last ${days.length === 1 ? "day" : `${days.length} days`} still had spend.`,
        action: "Pause every campaign in Ads Manager and Google Ads, and check for ad sets or campaigns with their own schedule.",
        impact: spend * 30,
      });
    }
    return out;
  }
  // Budget at x%: the planned daily spend, from the monthly budget or the week before the plan.
  const dim = daysInMonth(today);
  const before = r.daily.filter((d) => d.date < plan.from && d.date >= addDays(plan.from, -7));
  const baseline = r.client.targets.monthlyBudget
    ? r.client.targets.monthlyBudget / dim
    : before.length >= 3
      ? before.reduce((s, d) => s + d.metaSpend + d.googleSpend, 0) / before.length
      : null;
  if (baseline == null || budget?.pct == null) return out;
  const expected = (baseline * budget.pct) / 100;
  if (spend > expected * 1.3 && spend - expected > 5) {
    add({
      id: "plan-check",
      severity: "warning",
      area: "Ads",
      title: `Budget should be at ${budget.pct}%, but spend is ${m(spend)}/day (plan: about ${m(expected)})`,
      why: `${planLabel(budget, today)}. The planned daily spend comes from ${r.client.targets.monthlyBudget ? "the monthly budget" : "the week before the change"}.`,
      action: `Lower the daily budgets in Ads Manager and Google Ads to about ${m(expected)}/day in total.`,
      impact: (spend - expected) * 30,
    });
  }
  return out;
}
