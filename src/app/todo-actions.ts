"use server";

import { refresh } from "next/cache";
import type { TodoChange } from "@/lib/todo-shared";
import { updateTodos } from "@/lib/todos";

const KEY = /^[a-z0-9-]{1,64}:[\w.:-]{1,120}$/i;

export async function setTodo(keys: string[], change: TodoChange): Promise<{ ok: boolean; message?: string }> {
  if (!Array.isArray(keys) || !keys.length || keys.length > 50 || !keys.every((k) => typeof k === "string" && KEY.test(k))) {
    return { ok: false, message: "Unknown item." };
  }
  const clean: TodoChange = {};
  if (change?.status === null || change?.status === "done" || change?.status === "snoozed") clean.status = change.status;
  if (typeof change?.days === "number" && change.days > 0 && change.days <= 60) clean.days = change.days;
  if (change?.owner === null) clean.owner = null;
  else if (typeof change?.owner === "string" && change.owner.trim()) clean.owner = change.owner.trim().slice(0, 40);
  try {
    await updateTodos(keys, clean);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  refresh();
  return { ok: true };
}
