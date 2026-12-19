import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Section, Skeleton } from "@/components/ui";
import { getAllReports } from "@/lib/data";
import { buildDigest, DIGEST_RANGE, digestText } from "@/lib/digest";
import { getTodos } from "@/lib/todos";

export default function DigestPage() {
  return (
    <Suspense fallback={<Skeleton />}>
      <DigestPreview />
    </Suspense>
  );
}

async function DigestPreview() {
  await connection();
  const digest = buildDigest(await getAllReports(DIGEST_RANGE), await getTodos());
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
        </div>
        <CopyButton text={text} label="Copy for WhatsApp" />
      </div>
      <Section title="Message">
        <pre className="whitespace-pre-wrap p-4 font-sans text-[13px] leading-relaxed">{text}</pre>
      </Section>
    </div>
  );
}
