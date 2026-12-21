import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Section, Skeleton } from "@/components/ui";
import { money } from "@/lib/format";
import { settingsOverview } from "@/lib/settings";
import { storageInfo } from "@/lib/store";
import { CredentialsForm } from "./forms";

export default function SettingsPage(props: PageProps<"/settings">) {
  return (
    <Suspense fallback={<Skeleton />}>
      <SettingsView searchParams={props.searchParams} />
    </Suspense>
  );
}

function Notice({ tone, children }: { tone: "good" | "warning" | "critical"; children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-sm">
      <span aria-hidden="true" className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: `var(--${tone})` }} />
      <span>{children}</span>
    </p>
  );
}

function Dot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={on ? { background: "var(--good)" } : { border: "1.5px solid var(--ink-2)" }}
    />
  );
}

async function SettingsView({ searchParams }: { searchParams: PageProps<"/settings">["searchParams"] }) {
  const sp = await searchParams;
  await connection();
  const o = await settingsOverview();
  const storage = storageInfo();
  const open = process.env.NODE_ENV === "production" && !process.env.DASHBOARD_PASSWORD && process.env.ALLOW_OPEN_SETTINGS !== "true";
  const saved = typeof sp.saved === "string" ? sp.saved : null;
  const cronReady = Boolean(process.env.CRON_SECRET);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-0.5 text-sm text-ink-2">
          Connect the ad platforms once, then add each client. Tokens, secrets and API keys are encrypted before they&apos;re
          stored and are never shown again, only their last four characters. IDs (account IDs, the Google client ID and MCC ID)
          aren&apos;t secret, so they&apos;re shown in full.
        </p>
      </div>

      {saved && <Notice tone="good">Saved {saved}.</Notice>}
      {sp.deleted && <Notice tone="good">Client removed.</Notice>}
      {storage.problem && <Notice tone="warning">{storage.problem}</Notice>}
      {open && (
        <Notice tone="critical">
          This dashboard has no password, so saving is switched off. Set <code>DASHBOARD_PASSWORD</code> in the environment and
          redeploy.
        </Notice>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <Section title="Meta Ads" sub="One system user token covers every client ad account">
          <CredentialsForm section="meta" fields={o.meta} />
        </Section>
        <Section title="Google Ads" sub="One manager (MCC) login covers every client account">
          <CredentialsForm section="google" fields={o.google} />
        </Section>
      </div>

      <Section
        title="Morning digest"
        sub="Clients to bump and each client's fix-now items, sent on weekdays at about 7am (UK time)."
        right={
          <Link href="/digest" className="btn whitespace-nowrap">
            Preview
          </Link>
        }
      >
        <div className="grid gap-x-5 md:grid-cols-2">
          <CredentialsForm section="digest" fields={o.digest} testLabel="Send test now" />
          <div className="space-y-2 p-4 text-[13px] text-ink-2">
            <p>
              <strong className="text-ink">Email (through GHL):</strong> in your own sub-account, make a workflow with an Inbound
              Webhook trigger and paste its URL here. Add a Send Email action with the webhook&apos;s <code>subject</code> as the
              subject and <code>html</code> as the body.
            </p>
            <p>
              <strong className="text-ink">WhatsApp:</strong> the same workflow can send the <code>text</code> field instead
              (e.g. through WAGHL). Or copy it from the Preview page.
            </p>
            <p className="flex items-start gap-2">
              <Dot on={cronReady} />
              <span>
                {cronReady ? (
                  "Schedule is on (CRON_SECRET is set)."
                ) : (
                  <>
                    Schedule is off: add <code>CRON_SECRET</code> (any long random string) in Vercel › Settings › Environment
                    Variables and redeploy. Send test now works without it.
                  </>
                )}
              </span>
            </p>
          </div>
        </div>
      </Section>

      <div id="weekly-summary" className="scroll-mt-6">
        <Section title="Weekly summary" sub="Each client's last 7 days: what changed and what to do this week. Works with no key; a Grok or Claude key makes it AI-written.">
          <div className="grid gap-x-5 md:grid-cols-2">
            <CredentialsForm section="ai" fields={o.ai} />
            <div className="space-y-2 p-4 text-[13px] text-ink-2">
              <p>
                <strong className="text-ink">Where it shows:</strong> at the top of each client&apos;s page, with a Write / Rewrite
                button. Every Monday the digest writes a fresh one for every client and adds the headlines.
              </p>
              <p>
                <strong className="text-ink">No key:</strong> Pulse writes it itself: the biggest problem, what moved against the week
                before, and the first step of the top directions. Free, but it can&apos;t explain why things changed.
              </p>
              <p>
                <strong className="text-ink">Grok:</strong> sign in at console.x.ai (no X Premium or SuperGrok needed, those don&apos;t
                include the API), add a few dollars of credit under Billing, then API Keys › Create. Each summary costs cents.
              </p>
              <p>
                <strong className="text-ink">What the AI sees:</strong> the client&apos;s numbers, campaigns and directions from this
                dashboard. No lead names, phone numbers or emails.
              </p>
            </div>
          </div>
        </Section>
      </div>

      <Section
        title="Clients"
        sub="Each client needs its account IDs, a GHL token for its sub-account, and a target cost per lead."
        right={
          <Link href="/settings/clients/new" className="btn btn-primary whitespace-nowrap">
            Add client
          </Link>
        }
      >
        <div className="overflow-x-auto">
          <table className="data">
            <thead>
              <tr>
                <th>Client</th>
                <th>Meta</th>
                <th>Google Ads</th>
                <th>GHL</th>
                <th className="num">Target CPL</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {o.clients.map((c) => (
                <tr key={c.slug}>
                  <td>
                    <div className="font-medium">{c.name}</div>
                    {c.demo && <div className="text-xs text-ink-2">Sample data</div>}
                  </td>
                  <td>
                    <span className="inline-flex items-center gap-1.5 text-ink-2">
                      <Dot on={Boolean(c.metaAdAccountId)} />
                      {c.metaAdAccountId ?? "Not set"}
                    </span>
                  </td>
                  <td>
                    <span className="inline-flex items-center gap-1.5 text-ink-2">
                      <Dot on={Boolean(c.googleAdsCustomerId)} />
                      {c.googleAdsCustomerId ?? "Not set"}
                    </span>
                  </td>
                  <td>
                    <span className="inline-flex items-center gap-1.5 text-ink-2">
                      <Dot on={Boolean(c.ghlLocationId && c.ghl.source !== "none")} />
                      {!c.ghlLocationId ? "Not set" : c.ghl.source === "none" ? `${c.ghlLocationId} · no token` : c.ghlLocationId}
                    </span>
                  </td>
                  <td className="num">{money(c.targets.cpl, c.currency)}</td>
                  <td className="text-right">
                    <Link href={`/settings/clients/${c.slug}`} className="underline-offset-2 hover:underline">
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
              {!o.clients.length && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-ink-2">
                    No clients yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <p className="text-xs text-ink-2">
        Stored in {storage.kind === "redis" ? "Upstash Redis" : "data/settings.json on this server"}. Anything also set as an
        environment variable is used when nothing is saved here.
      </p>
    </div>
  );
}
