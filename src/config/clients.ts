import type { ClientConfig } from "@/lib/types";

/**
 * One entry per client. IDs here are not secret; tokens live in environment variables.
 *
 *  metaAdAccountId      Meta Ads Manager › account dropdown (act_…)
 *  googleAdsCustomerId  Google Ads › top-right customer ID (123-456-7890)
 *  ghlLocationId        GHL sub-account › Settings › Business Profile › Location ID
 *  GHL token            env var GHL_TOKEN_<SLUG>, e.g. GHL_TOKEN_NORTHSIDE_PLUMBING
 *
 * Easiest: add and edit clients in the dashboard under Settings. Once anything is saved
 * there, that list is used instead of this one. This file (or CLIENTS_JSON) is only the
 * starting list, with three demo clients on sample data.
 */
const defaults: ClientConfig[] = [
  {
    slug: "northside-plumbing",
    name: "Northside Plumbing",
    demo: true,
    targets: { cpl: 35, monthlyBudget: 4500, bookingRate: 0.4, showRate: 0.7 },
  },
  {
    slug: "bright-smile-dental",
    name: "Bright Smile Dental",
    demo: true,
    targets: { cpl: 45, monthlyBudget: 6000, bookingRate: 0.45, showRate: 0.7, minRoas: 3 },
  },
  {
    slug: "apex-roofing",
    name: "Apex Roofing",
    demo: true,
    targets: { cpl: 55, monthlyBudget: 4500, bookingRate: 0.4, showRate: 0.7, minRoas: 5 },
  },
  // {
  //   slug: "acme-electrical",
  //   name: "Acme Electrical",
  //   metaAdAccountId: "act_1234567890",
  //   googleAdsCustomerId: "123-456-7890",
  //   ghlLocationId: "AbCdEfGhIjKlMnOp",
  //   targets: { cpl: 40, monthlyBudget: 3000 },
  // },
];

function load(): ClientConfig[] {
  const raw = process.env.CLIENTS_JSON;
  if (!raw) return defaults;
  try {
    return JSON.parse(raw) as ClientConfig[];
  } catch {
    console.error("CLIENTS_JSON is not valid JSON; using the built-in client list.");
    return defaults;
  }
}

export const defaultClients = load();
