/** To-do types and helpers shared by server and client code. */
import type { Direction } from "./types";

export interface TodoState {
  status?: "done" | "snoozed";
  /** Hidden until this time (ms); after that the direction shows again if it still applies. */
  until?: number;
  owner?: string;
  at: number;
}
export type Todos = Record<string, TodoState>;

export interface TodoChange {
  /** null clears done/snoozed. */
  status?: "done" | "snoozed" | null;
  days?: number;
  /** null clears the owner. */
  owner?: string | null;
}

export const todoKey = (slug: string, id: string) => `${slug}:${id}`;
export const keysOf = (d: Direction) => (d.clients ?? [{ slug: d.clientSlug }]).map((c) => todoKey(c.slug, d.id));

export const isHidden = (t: TodoState | undefined, now: number) => Boolean(t?.status && (t.until ?? 0) > now);

export function todoFor(todos: Todos, d: Direction, now = Date.now()) {
  const states = keysOf(d).map((k) => todos[k]);
  const hidden = states.every((t) => isHidden(t, now));
  const owner = states.find((t) => t?.owner)?.owner;
  const first = states.find((t) => isHidden(t, now));
  return { hidden, owner, status: hidden ? first?.status : undefined, until: hidden ? first?.until : undefined };
}

/** Names already used, for the assign box. */
export function knownOwners(todos: Todos): string[] {
  return [...new Set(Object.values(todos).map((t) => t.owner).filter((x): x is string => Boolean(x)))].sort();
}

