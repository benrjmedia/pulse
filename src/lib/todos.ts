/**
 * Team to-dos on directions: mark done, snooze, assign. Keyed by client + direction id,
 * so the same problem keeps its state from day to day while it's still firing.
 * Stored as a Redis hash (one field per direction, so two people can update at once),
 * or data/todos.json without Redis.
 */
import "server-only";
import { cache } from "react";
import { hasRedis, readJsonFile, redis, writeJsonFile } from "./store";
import { isHidden, type TodoChange, type TodoState, type Todos } from "./todo-shared";

export type { TodoChange, TodoState, Todos } from "./todo-shared";

const HASH = "pulse:todos";
const FILE = "todos.json";
const DAY = 86_400_000;

export const getTodos = cache(async (): Promise<Todos> => {
  try {
    if (hasRedis()) {
      const flat: string[] = (await redis(["HGETALL", HASH])) ?? [];
      const out: Todos = {};
      for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = JSON.parse(flat[i + 1]);
      return out;
    }
    return (await readJsonFile<Todos>(FILE)) ?? {};
  } catch {
    return {}; // to-dos are a nice-to-have; never break the dashboard over them
  }
});

function apply(prev: TodoState | undefined, change: TodoChange, now: number): TodoState | null {
  const next: TodoState = { ...prev, at: now };
  if (change.status === null) {
    delete next.status;
    delete next.until;
  } else if (change.status) {
    next.status = change.status;
    next.until = now + (change.days ?? 1) * DAY;
  }
  if (change.owner === null) delete next.owner;
  else if (change.owner) next.owner = change.owner;
  return next.status || next.owner ? next : null;
}

/** Applies the change; returns each key's state from before it. */
export async function updateTodos(keys: string[], change: TodoChange): Promise<Record<string, TodoState | undefined>> {
  const now = Date.now();
  const before: Record<string, TodoState | undefined> = {};
  if (hasRedis()) {
    const current = await getTodos();
    for (const k of keys) {
      before[k] = current[k];
      const next = apply(current[k], change, now);
      await redis(next ? ["HSET", HASH, k, JSON.stringify(next)] : ["HDEL", HASH, k]);
    }
    return before;
  }
  const all = (await readJsonFile<Todos>(FILE)) ?? {};
  for (const k of keys) {
    before[k] = all[k];
    const next = apply(all[k], change, now);
    if (next) all[k] = next;
    else delete all[k];
  }
  // Drop expired entries nobody owns.
  for (const [k, t] of Object.entries(all)) if (!t.owner && !isHidden(t, now)) delete all[k];
  await writeJsonFile(FILE, all);
  return before;
}
