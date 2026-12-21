/**
 * Which GHL deals Pulse counts. Many accounts close deals by moving them to a stage called
 * "Won", "Lost" or "Not Qualified" instead of setting the deal's status, and keep imported
 * history in an archive pipeline. Both would otherwise show up as open deals going nowhere.
 * Shared by server and client code (Settings shows what's left out).
 */
import type { ClientConfig, Opportunity, PipelineInfo, Snapshot } from "./types";

const norm = (s?: string) => (s ?? "").trim().toLowerCase();

/** Pipeline names that look like imported history, not live deals. */
const ARCHIVE = /\b(archived?|old crm|legacy|imported|historic(al)?|pre[- ](nov|dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|20\d\d)\w*)\b/i;

/** Stage names that mean the deal is over. Checked before WON so "Closed Lost" isn't a win. */
const LOST = /\b(lost|closed[- ]?lost|not qualified|unqualified|disqualified|non[- ]?qualified|dead|junk|spam|do not (contact|call)|dnc|not interested|no longer interested|wrong number|invalid|archived?|declined|rejected)\b/i;
const WON = /\b(won|closed[- ]?won|sold|signed|job (done|completed?)|paid in full)\b/i;

/** "won" / "lost" for a stage whose name says the deal is over, else null. */
export function closedStage(stage: string): "won" | "lost" | null {
  if (LOST.test(stage)) return "lost";
  if (WON.test(stage.replace(/won't|won’t/gi, ""))) return "won";
  return null;
}

export const looksArchived = (pipeline: string) => ARCHIVE.test(pipeline);

/**
 * Pipelines Pulse leaves out for this client: the ones unticked in Settings, or, until that's
 * been saved, the ones whose name looks like an archive. The "counts as booked" pipeline is never left out.
 */
export function ignoredPipelines(client: Pick<ClientConfig, "ignoredPipelines" | "bookedStage">, pipelines: Pick<PipelineInfo, "name">[]): Set<string> {
  const booked = norm(client.bookedStage?.pipeline);
  const names = client.ignoredPipelines ?? pipelines.map((p) => p.name).filter(looksArchived);
  return new Set(names.map(norm).filter((n) => n && n !== booked));
}

/** The snapshot's deals with archive pipelines dropped and stage-closed deals marked won or lost. */
export function cleanDeals(client: ClientConfig, snap: Snapshot): Snapshot {
  const ghl = snap.ghl;
  if (!ghl.opportunities.length) return snap;
  const ignored = ignoredPipelines(client, ghl.pipelines ?? []);
  const opportunities: Opportunity[] = [];
  for (const o of ghl.opportunities) {
    if (ignored.has(norm(o.pipeline))) continue;
    const closed = o.status === "open" ? closedStage(o.stage) : null;
    opportunities.push(closed ? { ...o, status: closed } : o);
  }
  return { ...snap, ghl: { ...ghl, opportunities } };
}
