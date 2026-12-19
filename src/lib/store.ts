/**
 * Where settings entered in the dashboard are kept.
 *  - Upstash Redis / Vercel KV when its REST env vars are set (use this on Vercel)
 *  - otherwise a JSON file at data/settings.json (local dev, or any server with a disk)
 * Secret values are encrypted with AES-256-GCM before they are written anywhere.
 */
import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const KEY_NAME = "pulse:settings";
const DATA_DIR = process.env.SETTINGS_DIR || path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "settings.json");
const DEV_KEY_FILE = path.join(DATA_DIR, ".secret-key");

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

export function storageInfo(): { kind: "redis" | "file"; writable: boolean; problem?: string } {
  if (redisConfig()) return { kind: "redis", writable: true };
  if (process.env.VERCEL) {
    return {
      kind: "file",
      writable: false,
      problem:
        "Vercel can't keep files between requests. Add Upstash Redis from the Vercel Marketplace (it sets KV_REST_API_URL and KV_REST_API_TOKEN), then redeploy.",
    };
  }
  return { kind: "file", writable: true };
}

export const hasRedis = () => redisConfig() !== null;

/** Run one Redis command over Upstash's REST API. */
export async function redis(cmd: unknown[]): Promise<any> {
  const cfg = redisConfig()!;
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(`Settings storage: ${json.error ?? `HTTP ${res.status}`}`);
  return json.result;
}

export async function readRaw<T>(): Promise<T | null> {
  if (redisConfig()) {
    const v = await redis(["GET", KEY_NAME]);
    return v ? (JSON.parse(v) as T) : null;
  }
  try {
    return JSON.parse(await readFile(FILE, "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function writeRaw(value: unknown): Promise<void> {
  const info = storageInfo();
  if (!info.writable) throw new Error(info.problem);
  const text = JSON.stringify(value, null, 2);
  if (redisConfig()) {
    await redis(["SET", KEY_NAME, text]);
    return;
  }
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  await rename(tmp, FILE);
}

// ---------- small JSON documents (team to-dos etc.) ----------

/** Read a JSON file in the data folder (local / file storage only). */
export async function readJsonFile<T>(name: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ DATA_DIR, name), "utf8")) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

export async function writeJsonFile(name: string, value: unknown): Promise<void> {
  const info = storageInfo();
  if (!info.writable) throw new Error(info.problem);
  await mkdir(DATA_DIR, { recursive: true });
  const file = path.join(/*turbopackIgnore: true*/ DATA_DIR, name);
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`; // unique, so parallel writes can't clash
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

// ---------- encryption ----------

let cachedKey: Buffer | null = null;

/** APP_SECRET in production. In local dev a random key is created in data/ if it isn't set. */
async function encryptionKey(): Promise<Buffer> {
  if (cachedKey) return cachedKey;
  const secret = process.env.APP_SECRET;
  if (secret) return (cachedKey = createHash("sha256").update(secret).digest());
  if (process.env.NODE_ENV === "production") {
    throw new Error("Set APP_SECRET (any long random string) in the environment before saving tokens.");
  }
  try {
    cachedKey = Buffer.from((await readFile(DEV_KEY_FILE, "utf8")).trim(), "base64");
  } catch {
    cachedKey = randomBytes(32);
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(DEV_KEY_FILE, cachedKey.toString("base64"), { mode: 0o600 });
  }
  return cachedKey;
}

/** A key for signing links, kept apart from the encryption key. */
export async function signingKey(): Promise<Buffer> {
  return createHash("sha256").update("pulse-link-signing|").update(await encryptionKey()).digest();
}

export async function encrypt(plain: string): Promise<string> {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["enc", "v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export async function decrypt(value: string): Promise<string | undefined> {
  const [tag0, ver, iv, tag, data] = value.split(":");
  if (tag0 !== "enc" || ver !== "v1") return undefined;
  try {
    const decipher = createDecipheriv("aes-256-gcm", await encryptionKey(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return undefined; // wrong APP_SECRET or tampered value: treat as not set
  }
}
