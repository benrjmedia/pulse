import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { appUrl } from "./digest";
import { signingKey } from "./store";
import { loadSettings } from "./settings";
import type { ClientConfig } from "./types";

/**
 * Each client's lead report lives at /r/<token>. The token is signed with the app secret, so it
 * can't be guessed, and changing the client's shareVersion replaces it (the old link stops working).
 */
export async function shareToken(client: Pick<ClientConfig, "slug" | "shareVersion">): Promise<string> {
  const mac = createHmac("sha256", await signingKey()).update(`report|${client.slug}|${client.shareVersion ?? 1}`).digest();
  return mac.subarray(0, 18).toString("base64url");
}

export async function clientForToken(token: string): Promise<ClientConfig | null> {
  if (!/^[\w-]{24}$/.test(token)) return null;
  const given = Buffer.from(token);
  const { clients } = await loadSettings();
  for (const c of clients) {
    const want = Buffer.from(await shareToken(c));
    if (want.length === given.length && timingSafeEqual(want, given)) return c;
  }
  return null;
}

/** The full address of a client's lead report. */
export async function reportUrl(client: Pick<ClientConfig, "slug" | "shareVersion">): Promise<string> {
  let base = appUrl();
  if (!base) {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
    base = `${proto}://${host}`;
  }
  return `${base.replace(/\/$/, "")}/r/${await shareToken(client)}`;
}
