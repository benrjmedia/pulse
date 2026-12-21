import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { getPipelines } from "@/lib/data";
import { settingsOverview } from "@/lib/settings";
import { ClientForm, type ClientValues } from "../../forms";

type Props = PageProps<"/settings/clients/[slug]">;

export default function EditClientPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton />}>
      <EditClient params={props.params} />
    </Suspense>
  );
}

const pctText = (v?: number) => (v == null ? "" : String(Math.round(v * 1000) / 10));
const numText = (v?: number) => (v == null ? "" : String(v));

async function EditClient({ params }: Pick<Props, "params">) {
  const { slug } = await params;
  await connection();
  const isNew = slug === "new";
  const o = await settingsOverview();
  const c = isNew ? undefined : o.clients.find((x) => x.slug === slug);
  if (!isNew && !c) notFound();
  const stages = isNew ? { pipelines: [] } : await getPipelines(slug);

  const initial: ClientValues = {
    name: c?.name ?? "",
    slug: c?.slug ?? "",
    demo: c?.demo ?? false,
    currency: c?.currency ?? "GBP",
    metaAdAccountId: c?.metaAdAccountId ?? "",
    googleAdsCustomerId: c?.googleAdsCustomerId ?? "",
    ghlLocationId: c?.ghlLocationId ?? "",
    contactName: c?.contactName ?? "",
    contactPhone: c?.contactPhone ?? "",
    updateEvery: String(c?.updateEvery ?? 2),
    ignoredPipelines: c?.ignoredPipelines ? JSON.stringify(c.ignoredPipelines) : "",
    bookedStage: c?.bookedStage ? JSON.stringify({ pipeline: c.bookedStage.pipeline, stage: c.bookedStage.stage }) : "",
    cpl: numText(c?.targets.cpl),
    monthlyBudget: numText(c?.targets.monthlyBudget),
    bookingRate: pctText(c?.targets.bookingRate ?? (isNew ? 0.4 : undefined)),
    showRate: pctText(c?.targets.showRate ?? (isNew ? 0.7 : undefined)),
    minRoas: numText(c?.targets.minRoas),
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <div className="text-xs text-ink-2">
          <Link href="/settings" className="hover:text-ink hover:underline">Settings</Link> /
        </div>
        <h1 className="mt-0.5 text-xl font-semibold tracking-tight">{isNew ? "Add client" : c!.name}</h1>
        <p className="mt-0.5 text-sm text-ink-2">
          Fill in whichever accounts this client has. You can test the connections before saving.
        </p>
      </div>
      <ClientForm
        initial={initial}
        isNew={isNew}
        ghl={c?.ghl ?? { source: "none" }}
        pipelines={stages.pipelines}
        pipelineProblem={stages.problem}
      />
    </div>
  );
}
