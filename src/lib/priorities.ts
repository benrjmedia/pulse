import type { Direction } from "./types";

const SEV = { critical: 0, warning: 1, opportunity: 2, info: 3 } as const;

/** The same broken connection on several clients (one shared token) is one job, not several. */
export function mergeConnectionErrors(directions: Direction[]): Direction[] {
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

/** Worst first; a broken connection makes every other number wrong, so it leads its group. */
export function byPriority(a: Direction, b: Direction): number {
  return (
    SEV[a.severity] - SEV[b.severity] ||
    Number(b.id.startsWith("source-")) - Number(a.id.startsWith("source-")) ||
    (b.impact ?? 0) - (a.impact ?? 0)
  );
}

/** First sentence of the action, reworded to make sense outside the page (digest, summary). */
export function firstStep(d: Direction): string {
  const sentence = d.action.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? d.action;
  return sentence.replace(/\b(the )?(call|stale) list below\b/i, "the $2 list in Pulse").replace(/\bbelow\b/g, "in Pulse");
}
