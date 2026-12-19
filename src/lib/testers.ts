/** "Test connection" checks for the Settings page. Read-only API calls. */
import "server-only";
import { errorText } from "./format";
import type { GoogleCreds, MetaCreds } from "./settings";
import { ghl, isScopeError, testGhlMessages } from "./sources/ghl";
import { accessToken, gaql, GOOGLE_ADS_VERSION, googleError, googleHeaders, googleReady } from "./sources/google";
import { graphGet, graphList, metaAccount } from "./sources/meta";
import type { ClientConfig } from "./types";

export interface TestResult {
  label: string;
  ok: boolean;
  message: string;
  /** Not working, but optional: shown as a heads-up rather than a problem. */
  optional?: boolean;
}

/** Point at the usual cause when Google refuses for lack of API access. */
function googleHint(message: string): string {
  if (/permission|access|not approved|denied|developer.token|not enabled|has not been used/i.test(message)) {
    return `${message} Check the Google Ads API is enabled in the same Google Cloud project as the OAuth client, and that its access request has been approved (Cloud Console › Google Ads API).`;
  }
  return message;
}

export async function testMeta(creds: MetaCreds): Promise<TestResult> {
  if (!creds.accessToken) return { label: "Meta", ok: false, message: "No access token yet." };
  try {
    const me = await graphGet("me", { fields: "id,name" }, creds);
    const accounts = await graphList("me/adaccounts", { fields: "account_id", limit: "200" }, creds);
    return { label: "Meta", ok: true, message: `Connected as ${me.name ?? me.id}. Can see ${accounts.length} ad account${accounts.length === 1 ? "" : "s"}.` };
  } catch (e) {
    return { label: "Meta", ok: false, message: errorText(e) };
  }
}

export async function testGoogle(creds: GoogleCreds): Promise<TestResult> {
  if (!googleReady(creds)) {
    return { label: "Google Ads", ok: false, message: "Needs the OAuth client ID, client secret and refresh token." };
  }
  try {
    const res = await fetch(`https://googleads.googleapis.com/${GOOGLE_ADS_VERSION}/customers:listAccessibleCustomers`, {
      headers: googleHeaders(creds, await accessToken(creds)),
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw googleError(json, res.status);
    const n = json?.resourceNames?.length ?? 0;
    return { label: "Google Ads", ok: true, message: `Connected. This login can open ${n} account${n === 1 ? "" : "s"} directly.` };
  } catch (e) {
    return { label: "Google Ads", ok: false, message: googleHint(errorText(e)) };
  }
}

export async function testClient(
  client: ClientConfig,
  meta: MetaCreds,
  google: GoogleCreds,
  ghlToken: string | undefined,
): Promise<TestResult[]> {
  const out: Promise<TestResult>[] = [];

  if (client.metaAdAccountId) {
    out.push(
      (async () => {
        if (!meta.accessToken) return { label: "Meta", ok: false, message: "Add the Meta access token at the top of Settings first." };
        try {
          const a = await graphGet(metaAccount(client.metaAdAccountId!), { fields: "name,currency,account_status" }, meta);
          const active = a.account_status === 1 ? "active" : `status ${a.account_status}`;
          return { label: "Meta", ok: true, message: `${a.name} (${a.currency}, ${active}).` };
        } catch (e) {
          return { label: "Meta", ok: false, message: errorText(e) };
        }
      })(),
    );
  }

  if (client.googleAdsCustomerId) {
    out.push(
      (async () => {
        if (!googleReady(google)) return { label: "Google Ads", ok: false, message: "Add the Google Ads credentials at the top of Settings first." };
        try {
          const [row] = await gaql(client.googleAdsCustomerId!, "SELECT customer.descriptive_name, customer.currency_code FROM customer LIMIT 1", google);
          return { label: "Google Ads", ok: true, message: `${row?.customer?.descriptiveName ?? "Account found"} (${row?.customer?.currencyCode ?? "?"}).` };
        } catch (e) {
          return { label: "Google Ads", ok: false, message: googleHint(errorText(e)) };
        }
      })(),
    );
  }

  if (client.ghlLocationId) {
    out.push(
      (async () => {
        if (!ghlToken) return { label: "GHL", ok: false, message: "Add this sub-account's Private Integration token." };
        try {
          const json = await ghl(ghlToken, "/contacts/search", { method: "POST", body: { locationId: client.ghlLocationId, page: 1, pageLimit: 1 } });
          const total = json.total ?? json.meta?.total;
          return { label: "GHL", ok: true, message: `Connected${total != null ? `. ${Number(total).toLocaleString("en-GB")} contacts in this sub-account` : ""}.` };
        } catch (e) {
          return { label: "GHL", ok: false, message: errorText(e) };
        }
      })(),
    );
    if (ghlToken) {
      out.push(
        (async () => {
          const label = "GHL speed to lead";
          try {
            await testGhlMessages(ghlToken, client.ghlLocationId!);
            return { label, ok: true, message: "Can read conversations, so reply times will be measured." };
          } catch (e) {
            if (isScopeError(e)) {
              return { label, ok: false, optional: true, message: "Add the conversations/message.readonly scope to this token (GHL › Settings › Private Integrations › Edit) to measure reply times." };
            }
            return { label, ok: false, message: errorText(e) };
          }
        })(),
      );
    }
  }

  if (!out.length) return [{ label: "Client", ok: false, message: "Add at least one account ID to test." }];
  return Promise.all(out);
}
