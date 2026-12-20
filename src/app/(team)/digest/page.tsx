import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Section, Skeleton } from "@/components/ui";
import { getAllReports } from "@/lib/data";
import { BUMP_RANGE, buildDigest, DIGEST_RANGE, digestText } from "@/lib/digest";
import { getActivity } from "@/lib/activity";
import { getSummaries } from "@/lib/summary";
import { getTodos } from "@/lib/todos";

export default function DigestPage(props: PageProps<"/digest">) {
  return (
    <Suspense fallback={<Skeleton />}>
      <DigestPreview searchParams={props.searchParams} />
    </Suspense>
  );
}

async function DigestPreview({ searchParams }: Pick<PageProps<"/digest">, "searchParams">) {
  const sp = await searchParams;
  await connection();
  // Monday's version carries each client's weekly summary; the preview shows the saved ones.
  const weekly = sp.weekly === "1";
  const [reports, week, todos, summaries, activity] = await Promise.all([
    getAllReports(DIGEST_RANGE),
    getAllReports(BUMP_RANGE),
    getTodos(),
    weekly ? getSummaries() : {},
    getActivity(),
  ]);
  const digest = buildDigest(reports, todos, summaries, week, activity);
  const text = digestText(digest, "whatsapp");
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-xs text-ink-2">
            <Link href="/settings" className="hover:text-ink hover:underline">Settings</Link> /
          </div>
          <h1 className="mt-0.5 text-xl font-semibold tracking-tight">Morning digest</h1>
          <p className="mt-0.5 text-sm text-ink-2">What the team gets on weekday mornings, from today&apos;s data. Ready to paste into WhatsApp.</p>
          <div className="mt-2 flex gap-1 text-xs" role="group" aria-label="Which day">
            <Link href="/digest" aria-current={weekly ? undefined : "page"} className={`rounded-md border border-line px-2 py-1 ${weekly ? "text-ink-2 hover:bg-hover" : "bg-hover font-medium"}`}>
              Tuesday to Friday
            </Link>
            <Link href="/digest?weekly=1" aria-current={weekly ? "page" : undefined} className={`rounded-md border border-line px-2 py-1 ${weekly ? "bg-hover font-medium" : "text-ink-2 hover:bg-hover"}`}>
              Monday, with weekly summaries
            </Link>
          </div>
        </div>
        <CopyButton text={text} label="Copy for WhatsApp" />
      </div>
      <Section title="Message">
        <pre className="whitespace-pre-wrap p-4 font-sans text-[13px] leading-relaxed">{text}</pre>
      </Section>
    </div>
  );
}
