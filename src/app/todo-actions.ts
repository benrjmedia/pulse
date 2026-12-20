"use server";

import { refresh } from "next/cache";
import { changeActivity, logActivity } from "@/lib/activity";
import type { TodoChange } from "@/lib/todo-shared";
import { updateTodos } from "@/lib/todos";

const KEY = /^[a-z0-9-]{1,64}:[\w.:-]{1,120}$/i;

/** `title` is the direction's title, kept in the client's activity log when it's marked done. */
export async function setTodo(keys: string[], change: TodoChange, title?: string): Promise<{ ok: boolean; message?: string }> {
  if (!Array.isArray(keys) || !keys.length || keys.length > 50 || !keys.every((k) => typeof k === "string" && KEY.test(k))) {
    return { ok: false, message: "Unknown item." };
  }
  const clean: TodoChange = {};
  if (change?.status === null || change?.status === "done" || change?.status === "snoozed") clean.status = change.status;
  if (typeof change?.days === "number" && change.days > 0 && change.days <= 60) clean.days = change.days;
  if (change?.owner === null) clean.owner = null;
  else if (typeof change?.owner === "string" && change.owner.trim()) clean.owner = change.owner.trim().slice(0, 40);
  try {
    const before = await updateTodos(keys, clean);
    // The log feeds "what we've done" in client updates; undoing a Done takes it back out.
    const note = typeof title === "string" ? title.slice(0, 200) : undefined;
    for (const k of keys) {
      const [slug, ...rest] = k.split(":");
      const id = rest.join(":");
      if (clean.status === "done") await logActivity(slug, { kind: "done", id, title: note });
      else if (clean.status === null && before[k]?.status === "done") {
        await changeActivity(slug, (log) => {
          const i = log.findIndex((a) => a.kind === "done" && a.id === id);
          return i < 0 ? log : log.filter((_, j) => j !== i);
        });
      }
    }
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}
