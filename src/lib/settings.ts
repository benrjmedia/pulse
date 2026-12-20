/**
 * Connection settings and clients, editable from the Settings page.
 * Saved values win; environment variables are the fallback, so both setups work.
 */
import "server-only";
import { cache } from "react";
import { defaultClients } from "@/config/clients";
import { ghlTokenEnvName } from "./sources/ghl";
import { decrypt, encrypt, readRaw, writeRaw } from "./store";
import type { ClientConfig } from "./types";

export interface MetaCreds {
  accessToken?: string;
  appSecret?: string;
}
export interface GoogleCreds {
  developerToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  loginCustomerId?: string;
}

export interface DigestCreds {
  slackWebhookUrl?: string;
  webhookUrl?: string;
}

export interface AiCreds {
  /** Claude (Anthropic) key. */
  apiKey?: string;
  /** Grok (xAI) key. */
  grokKey?: string;
  /** Grok model id; blank = the newest one the key can use. */
  grokModel?: string;
}

export interface FieldDef {
  key: string;
  label: string;
  secret: boolean;
  env: string;
  help?: string;
  optional?: boolean;
}

export const META_FIELDS: FieldDef[] = [
  { key: "accessToken", label: "Access token", secret: true, env: "META_ACCESS_TOKEN", help: "System user token with ads_read, from Business Settings › System users." },
  { key: "appSecret", label: "App secret", secret: true, env: "META_APP_SECRET", optional: true, help: "Only if your Meta app has \"Require app secret\" switched on." },
];

// Google Ads API access is now granted to the Google Cloud project behind the OAuth
// client (Cloud Console › Google Ads API), so the developer token is optional.
export const GOOGLE_FIELDS: FieldDef[] = [
  { key: "clientId", label: "OAuth client ID", secret: false, env: "GOOGLE_ADS_CLIENT_ID", help: "Google Cloud › APIs & Services › Credentials" },
  { key: "clientSecret", label: "OAuth client secret", secret: true, env: "GOOGLE_ADS_CLIENT_SECRET" },
  { key: "refreshToken", label: "Refresh token", secret: true, env: "GOOGLE_ADS_REFRESH_TOKEN", help: "From OAuth Playground with the adwords scope." },
  { key: "loginCustomerId", label: "Manager (MCC) ID", secret: false, env: "GOOGLE_ADS_LOGIN_CUSTOMER_ID", help: "123-456-7890" },
  { key: "developerToken", label: "Developer token", secret: true, env: "GOOGLE_ADS_DEVELOPER_TOKEN", optional: true, help: "Only for older setups that already have one. New access is granted to your Google Cloud project, so leave this blank." },
];

export const DIGEST_FIELDS: FieldDef[] = [
  { key: "webhookUrl", label: "Webhook (GHL, Make.com, Zapier)", secret: true, env: "DIGEST_WEBHOOK_URL", optional: true, help: "Gets the digest as JSON: subject and html for an email, text for WhatsApp. A GHL workflow with an Inbound Webhook trigger sends it on." },
  { key: "slackWebhookUrl", label: "Slack webhook URL", secret: true, env: "DIGEST_SLACK_WEBHOOK_URL", optional: true, help: "Only if you use Slack: Apps › Incoming Webhooks › Add to Slack, pick the channel, copy the URL." },
];

// No key at all is fine: Pulse then writes the summary itself from the numbers (see summary.ts).
export const AI_FIELDS: FieldDef[] = [
  { key: "grokKey", label: "Grok (xAI) API key", secret: true, env: "XAI_API_KEY", optional: true, help: "console.x.ai › API Keys › Create API key. Pay as you go: add a few dollars of credit under Billing first." },
  { key: "grokModel", label: "Grok model", secret: false, env: "XAI_MODEL", optional: true, help: "Blank = the newest Grok model the key can use" },
  { key: "apiKey", label: "Claude API key", secret: true, env: "ANTHROPIC_API_KEY", optional: true, help: "Or Claude instead: platform.claude.com › API keys. If both keys are set, Grok writes." },
];

export type Section = "meta" | "google" | "digest" | "ai";
export const SECTIONS: Section[] = ["meta", "google", "digest", "ai"];
export const FIELDS: Record<Section, FieldDef[]> = { meta: META_FIELDS, google: GOOGLE_FIELDS, digest: DIGEST_FIELDS, ai: AI_FIELDS };

interface StoredClient extends ClientConfig {
  ghlToken?: string; // encrypted
}
interface StoredSettings {
  version: 1;
  updatedAt?: string;
  meta?: Record<string, string>; // encrypted values
  google?: Record<string, string>;
  digest?: Record<string, string>;
  ai?: Record<string, string>;
  clients?: StoredClient[];
}

export interface Settings {
  updatedAt: string;
  meta: MetaCreds;
  google: GoogleCreds;
  digest: DigestCreds;
  ai: AiCreds;
  clients: ClientConfig[];
  ghlTokens: Record<string, string | undefined>;
}

async function readStored(): Promise<StoredSettings> {
  return (await readRaw<StoredSettings>()) ?? { version: 1 };
}

async function decryptSection(section: Section, stored: StoredSettings): Promise<Record<string, string | undefined>> {
  const out: Record<string, string | undefined> = {};
  for (const f of FIELDS[section]) {
    const saved = stored[section]?.[f.key];
    out[f.key] = (saved ? await decrypt(saved) : undefined) || process.env[f.env] || undefined;
  }
  return out;
}

/** Effective settings for this request (saved values over env vars). */
export const loadSettings = cache(async (): Promise<Settings> => {
  const stored = await readStored();
  const clients: ClientConfig[] = (stored.clients ?? defaultClients).map(({ ...c }) => {
    delete (c as StoredClient).ghlToken;
    return c;
  });
  const ghlTokens: Record<string, string | undefined> = {};
  for (const c of stored.clients ?? defaultClients) {
    const saved = (c as StoredClient).ghlToken;
    ghlTokens[c.slug] = (saved ? await decrypt(saved) : undefined) || process.env[ghlTokenEnvName(c.slug)] || undefined;
  }
  return {
    updatedAt: stored.updatedAt ?? "env",
    meta: await decryptSection("meta", stored),
    google: await decryptSection("google", stored),
    digest: await decryptSection("digest", stored),
    ai: await decryptSection("ai", stored),
    clients,
    ghlTokens,
  };
});

export async function getClients(): Promise<ClientConfig[]> {
  return (await loadSettings()).clients;
}

// ---------- what the Settings page may show (never secret values) ----------

export interface FieldStatus extends FieldDef {
  source: "saved" | "env" | "none";
  /** Masked secret ("…a1b2") or the plain value for non-secret fields. */
  hint?: string;
}

const mask = (v: string) => `…${v.slice(-4)}`;

async function statusFor(def: FieldDef, saved: string | undefined): Promise<FieldStatus> {
  const plain = saved ? await decrypt(saved) : undefined;
  if (plain) return { ...def, source: "saved", hint: def.secret ? mask(plain) : plain };
  const env = process.env[def.env];
  if (env) return { ...def, source: "env", hint: def.secret ? mask(env) : env };
  return { ...def, source: "none" };
}

export async function settingsOverview() {
  const stored = await readStored();
  const list = stored.clients ?? defaultClients;
  return {
    meta: await Promise.all(META_FIELDS.map((f) => statusFor(f, stored.meta?.[f.key]))),
    google: await Promise.all(GOOGLE_FIELDS.map((f) => statusFor(f, stored.google?.[f.key]))),
    digest: await Promise.all(DIGEST_FIELDS.map((f) => statusFor(f, stored.digest?.[f.key]))),
    ai: await Promise.all(AI_FIELDS.map((f) => statusFor(f, stored.ai?.[f.key]))),
    clients: await Promise.all(
      list.map(async (c) => {
        const { ghlToken, ...rest } = c as StoredClient;
        const ghl = await statusFor(
          { key: "ghlToken", label: "GHL token", secret: true, env: ghlTokenEnvName(c.slug) },
          ghlToken,
        );
        return { ...rest, ghl };
      }),
    ),
  };
}

// ---------- writes ----------

async function save(stored: StoredSettings) {
  stored.updatedAt = new Date().toISOString();
  await writeRaw(stored);
}

/** Set typed values, remove cleared ones, keep the rest. */
export async function saveSection(section: Section, values: Record<string, string>, clear: string[]) {
  const stored = await readStored();
  const current = { ...(stored[section] ?? {}) };
  for (const f of FIELDS[section]) {
    const v = values[f.key]?.trim();
    if (v) current[f.key] = await encrypt(v);
    else if (clear.includes(f.key)) delete current[f.key];
  }
  stored[section] = current;
  await save(stored);
}

export function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

export async function saveClient(
  client: ClientConfig,
  opts: { originalSlug?: string; ghlToken?: string; clearGhlToken?: boolean },
) {
  const stored = await readStored();
  const list: StoredClient[] = [...(stored.clients ?? defaultClients.map((c) => ({ ...c })))];
  const idx = opts.originalSlug ? list.findIndex((c) => c.slug === opts.originalSlug) : -1;
  if (idx === -1 && list.some((c) => c.slug === client.slug)) {
    throw new Error(`A client with the slug "${client.slug}" already exists.`);
  }
  const prev = idx >= 0 ? list[idx] : undefined;
  let ghlToken = prev?.ghlToken;
  if (opts.ghlToken?.trim()) ghlToken = await encrypt(opts.ghlToken.trim());
  else if (opts.clearGhlToken) ghlToken = undefined;
  const next: StoredClient = {
    ...client,
    // set in config only, not in the form: keep it
    ...(prev?.metaLeadActionTypes && !client.metaLeadActionTypes ? { metaLeadActionTypes: prev.metaLeadActionTypes } : {}),
    ...(prev?.shareVersion && !client.shareVersion ? { shareVersion: prev.shareVersion } : {}),
    ...(ghlToken ? { ghlToken } : {}),
  };
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  stored.clients = list;
  await save(stored);
}

/** Replaces a client's lead report link: the old link stops working. */
export async function newShareVersion(slug: string): Promise<void> {
  const stored = await readStored();
  const list: StoredClient[] = [...(stored.clients ?? defaultClients.map((c) => ({ ...c })))];
  const c = list.find((x) => x.slug === slug);
  if (!c) throw new Error("Client not found.");
  c.shareVersion = (c.shareVersion ?? 1) + 1;
  stored.clients = list;
  await save(stored);
}

export async function deleteClient(slug: string) {
  const stored = await readStored();
  stored.clients = (stored.clients ?? defaultClients.map((c) => ({ ...c }))).filter((c) => c.slug !== slug);
  await save(stored);
}
