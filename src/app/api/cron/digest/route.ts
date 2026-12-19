import { isSummaryDay, runDigest } from "@/lib/digest";
import { loadSettings } from "@/lib/settings";
import { writeAllSummaries } from "@/lib/summary";

// Fetching every client fresh can take a while on a cold start.
export const maxDuration = 300;

/**
 * Called by Vercel Cron on weekday mornings (see vercel.json). Vercel sends
 * "Authorization: Bearer $CRON_SECRET" when CRON_SECRET is set in the project.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "Set CRON_SECRET in the Vercel project to turn on the morning digest." }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const s = await loadSettings();
  // Mondays (or ?weekly=1): Claude writes each client's weekly summary first.
  const weekly = isSummaryDay() || new URL(request.url).searchParams.get("weekly") === "1";
  if (!s.digest.slackWebhookUrl && !s.digest.webhookUrl) {
    const summaries = weekly ? await writeAllSummaries(true) : [];
    return Response.json({ skipped: "No Slack or webhook URL saved in Settings › Morning digest.", summaries });
  }
  // Fresh data: this also warms the cache for the team's first look of the day.
  const { digest, results, summaries } = await runDigest(s.digest, { fresh: true, weekly });
  const failed = results.filter((r) => !r.ok);
  return Response.json({ sent: results, fixNow: digest.fixNow, summaries }, { status: failed.length ? 502 : 200 });
}
