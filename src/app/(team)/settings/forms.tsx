"use client";

import { closedStage, ignoredPipelines, looksArchived } from "@/lib/deals";
import { startTransition, useActionState, useEffect, useRef } from "react";
import type { FieldStatus } from "@/lib/settings";
import type { PipelineInfo } from "@/lib/types";
import type { TestResult } from "@/lib/testers";
import { clientAction, connectionAction, type FormState } from "./actions";

/**
 * Submit without React's automatic form reset, so values typed before "Test" or a
 * validation error stay in the fields.
 */
function submitWith(action: (fd: FormData) => void) {
  return (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const fd = new FormData(e.currentTarget, submitter);
    startTransition(() => action(fd));
  };
}

function Status({ f }: { f: Pick<FieldStatus, "source" | "hint"> }) {
  const text = f.source === "saved" ? `Saved · ${f.hint}` : f.source === "env" ? `From environment · ${f.hint}` : "Not set";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-2">
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 rounded-full"
        style={f.source === "none" ? { border: "1.5px solid var(--ink-2)" } : { background: "var(--good)" }}
      />
      {text}
    </span>
  );
}

function Result({ ok, optional, message }: { ok?: boolean; optional?: boolean; message: string }) {
  const tone = ok ? "var(--good)" : optional ? "var(--warning)" : "var(--critical)";
  return (
    <p className="flex items-start gap-2 text-[13px]" role="status">
      <span aria-hidden="true" className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: tone }} />
      <span>
        <span className="font-medium">{ok ? "OK: " : optional ? "Optional: " : "Problem: "}</span>
        {message}
      </span>
    </p>
  );
}

function Results({ results }: { results: TestResult[] }) {
  return (
    <ul className="space-y-1.5">
      {results.map((r) => (
        <li key={r.label}>
          <Result ok={r.ok} optional={r.optional} message={`${r.label}: ${r.message}`} />
        </li>
      ))}
    </ul>
  );
}

function CredField({ f }: { f: FieldStatus }) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={`f-${f.key}`} className="text-xs font-medium">
          {f.label}
          {f.optional && <span className="font-normal text-ink-2"> (optional)</span>}
        </label>
        <Status f={f} />
      </div>
      <input
        id={`f-${f.key}`}
        name={f.key}
        type={f.secret ? "password" : "text"}
        defaultValue={!f.secret && f.source === "saved" ? f.hint : undefined}
        placeholder={
          f.secret ? (f.source === "none" ? "Paste here" : "Leave blank to keep the current value") : f.source === "env" ? f.hint : f.help
        }
        autoComplete="off"
        spellCheck={false}
        className="input"
      />
      <div className="flex items-start justify-between gap-3">
        {f.help && f.secret ? <span className="text-xs text-ink-2">{f.help}</span> : <span />}
        {f.source === "saved" && (
          <label className="inline-flex shrink-0 items-center gap-1.5 text-xs text-ink-2">
            <input type="checkbox" name={`clear_${f.key}`} /> Remove
          </label>
        )}
      </div>
    </div>
  );
}

export function CredentialsForm({
  section,
  fields,
  testLabel = "Test connection",
}: {
  section: "meta" | "google" | "digest" | "ai";
  fields: FieldStatus[];
  testLabel?: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(connectionAction, {});
  const form = useRef<HTMLFormElement>(null);
  // Clear pasted secrets once they're safely saved.
  useEffect(() => {
    if (state.saved) form.current?.reset();
  }, [state.at, state.saved]);
  return (
    <form ref={form} onSubmit={submitWith(action)} className="space-y-3 p-4">
      <input type="hidden" name="section" value={section} />
      {fields.map((f) => (
        <CredField key={f.key} f={f} />
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button name="intent" value="save" className="btn btn-primary" disabled={pending}>
          Save
        </button>
        <button name="intent" value="test" className="btn" disabled={pending}>
          {testLabel}
        </button>
        {pending && <span className="text-xs text-ink-2">Working…</span>}
      </div>
      {state.message && !pending && <Result ok={state.ok} message={state.message} />}
      {state.results && !pending && <Results results={state.results} />}
    </form>
  );
}

export interface ClientValues {
  name: string;
  slug: string;
  demo: boolean;
  currency: string;
  metaAdAccountId: string;
  googleAdsCustomerId: string;
  ghlLocationId: string;
  bookedStage: string;
  /** JSON array of pipeline names left out, or "" for the default (archive-looking ones). */
  ignoredPipelines: string;
  contactName: string;
  contactPhone: string;
  updateEvery: string;
  cpl: string;
  monthlyBudget: string;
  bookingRate: string;
  showRate: string;
  minRoas: string;
}

function Input({
  name,
  label,
  value,
  placeholder,
  help,
  type = "text",
  required,
}: {
  name: keyof ClientValues | "ghlToken";
  label: string;
  value?: string;
  placeholder?: string;
  help?: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={`c-${name}`} className="text-xs font-medium">
        {label}
        {required && <span className="text-ink-2"> *</span>}
      </label>
      <input
        id={`c-${name}`}
        name={name}
        type={type}
        defaultValue={value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        required={required}
        className="input"
      />
      {help && <p className="text-xs text-ink-2">{help}</p>}
    </div>
  );
}

const stageValue = (pipeline: string, stage: string) => JSON.stringify({ pipeline, stage });

function BookedStageSelect({ value, pipelines, isNew, problem }: { value: string; pipelines: PipelineInfo[]; isNew: boolean; problem?: string }) {
  const known = !value || pipelines.some((p) => p.stages.some((st) => stageValue(p.name, st) === value));
  let current: { pipeline: string; stage: string } | null = null;
  try {
    current = value ? JSON.parse(value) : null;
  } catch {}
  const help = isNew
    ? "Save the client with its GHL token first, then come back here to pick a stage."
    : problem
      ? `Couldn't load the stages from GHL: ${problem}`
      : !pipelines.length
        ? "No pipelines found in GHL for this client yet."
        : "A lead counts as booked once its deal reaches this stage or a later one, or is won. A deal marked lost after that point still counts; one sitting in a \"Lost\" or \"Not Qualified\" stage doesn't.";
  return (
    <div className="space-y-1">
      <label htmlFor="c-bookedStage" className="text-xs font-medium">Counts as booked when</label>
      <select id="c-bookedStage" name="bookedStage" defaultValue={value} className="input">
        <option value="">They book a GHL calendar appointment</option>
        <option disabled>Or their deal reaches a stage (or a later one):</option>
        {pipelines.map((p) => (
          <optgroup key={p.name} label={p.name}>
            {p.stages.map((st) => (
              <option key={st} value={stageValue(p.name, st)}>
                {p.name} › {st}
              </option>
            ))}
          </optgroup>
        ))}
        {!known && current && (
          <option value={value}>Their deal reaches “{current.stage}” ({current.pipeline}, not found in GHL)</option>
        )}
      </select>
      <p className="text-xs text-ink-2">{help}</p>
    </div>
  );
}

/**
 * Which GHL pipelines count. Unticked ones (by default, any that look like an imported archive)
 * are left out of deals, stuck deals and revenue. Also lists the stages Pulse treats as closed.
 */
function PipelinePicker({ pipelines, ignoredValue, bookedValue }: { pipelines: PipelineInfo[]; ignoredValue: string; bookedValue: string }) {
  let saved: string[] | undefined;
  let booked: { pipeline: string; stage: string } | undefined;
  try {
    saved = ignoredValue ? JSON.parse(ignoredValue) : undefined;
  } catch {}
  try {
    booked = bookedValue ? JSON.parse(bookedValue) : undefined;
  } catch {}
  const ignored = ignoredPipelines({ ignoredPipelines: saved, bookedStage: booked }, pipelines);
  return (
    <div className="space-y-1.5 border-t border-line pt-3">
      <input type="hidden" name="pipelinesShown" value={JSON.stringify(pipelines.map((p) => p.name))} />
      <div className="text-xs font-medium">Pipelines Pulse uses</div>
      <ul className="space-y-1.5">
        {pipelines.map((p) => {
          const closed = p.stages.map((st) => [st, closedStage(st)] as const).filter(([, c]) => c);
          return (
            <li key={p.name}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="usePipeline" value={p.name} defaultChecked={!ignored.has(p.name.trim().toLowerCase())} className="mt-1" />
                <span>
                  {p.name}
                  {looksArchived(p.name) && <span className="text-xs text-ink-2"> · looks like an archive</span>}
                  {closed.length > 0 && (
                    <span className="block text-xs text-ink-2">
                      Closed stages: {closed.map(([st, c]) => `${st} (${c})`).join(", ")}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-ink-2">
        Unticked pipelines are left out of deals, stuck deals and revenue. Deals in a closed stage count as won or lost even if GHL
        still has them open, so they never show as stuck or in the call list.
      </p>
    </div>
  );
}

export function ClientForm({
  initial,
  isNew,
  ghl,
  pipelines = [],
  pipelineProblem,
}: {
  initial: ClientValues;
  isNew: boolean;
  ghl: Pick<FieldStatus, "source" | "hint">;
  pipelines?: PipelineInfo[];
  pipelineProblem?: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(clientAction, {});
  const v = (k: keyof ClientValues) => state.values?.[k] ?? String(initial[k] ?? "");
  const demo = state.values ? state.values.demo === "on" : initial.demo;

  return (
    <form onSubmit={submitWith(action)} className="space-y-5">
      {!isNew && <input type="hidden" name="originalSlug" value={initial.slug} />}

      <fieldset className="card space-y-3 p-4">
        <legend className="sr-only">Client</legend>
        <h2 className="text-sm font-semibold">Client</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input name="name" label="Name" value={v("name")} required placeholder="Acme Electrical" />
          {isNew ? (
            <Input name="slug" label="Slug" value={v("slug")} placeholder="Made from the name" help="Used in the page address." />
          ) : (
            <div className="space-y-1">
              <span className="text-xs font-medium">Slug</span>
              <p className="py-1.5 text-sm text-ink-2">/clients/{initial.slug}</p>
            </div>
          )}
          <Input name="currency" label="Currency" value={v("currency") || "GBP"} placeholder="GBP" />
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" name="demo" defaultChecked={demo} />
            Show sample data instead of live data
          </label>
        </div>
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="sr-only">Accounts</legend>
        <h2 className="text-sm font-semibold">Accounts</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input name="metaAdAccountId" label="Meta ad account ID" value={v("metaAdAccountId")} placeholder="act_1234567890" help="Ads Manager › account dropdown." />
          <Input name="googleAdsCustomerId" label="Google Ads customer ID" value={v("googleAdsCustomerId")} placeholder="123-456-7890" help="Top right in Google Ads." />
          <Input name="ghlLocationId" label="GHL location ID" value={v("ghlLocationId")} placeholder="AbCdEfGhIjKl" help="Sub-account › Settings › Business Profile." />
          <div className="space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor="c-ghlToken" className="text-xs font-medium">GHL Private Integration token</label>
              <Status f={ghl} />
            </div>
            <input
              id="c-ghlToken"
              name="ghlToken"
              type="password"
              placeholder={ghl.source === "none" ? "pit-…" : "Leave blank to keep the current token"}
              autoComplete="off"
              spellCheck={false}
              className="input"
            />
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs text-ink-2">Settings › Private Integrations. Read-only scopes for contacts, opportunities, calendars and calendar events.</p>
              {ghl.source === "saved" && (
                <label className="inline-flex shrink-0 items-center gap-1.5 text-xs text-ink-2">
                  <input type="checkbox" name="clearGhlToken" /> Remove
                </label>
              )}
            </div>
          </div>
        </div>
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="sr-only">Who works the leads</legend>
        <h2 className="text-sm font-semibold">Who works the leads</h2>
        <p className="-mt-2 text-xs text-ink-2">For the &ldquo;Bump client&rdquo; message and their regular updates.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input name="contactName" label="Name" value={v("contactName")} placeholder="Sarah" />
          <Input name="contactPhone" label="WhatsApp number" value={v("contactPhone")} placeholder="+353 87 123 4567" help="With the country code, so the message opens straight in their chat." />
          <div className="space-y-1">
            <label htmlFor="c-updateEvery" className="text-xs font-medium">
              Send them an update
            </label>
            <select id="c-updateEvery" name="updateEvery" defaultValue={v("updateEvery") || "2"} className="input">
              <option value="1">Every day</option>
              <option value="2">Every other day</option>
              <option value="0">Never</option>
            </select>
            <p className="text-xs text-ink-2">A short &ldquo;we&apos;re on it&rdquo; message. Today shows whose is due.</p>
          </div>
        </div>
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="sr-only">Bookings</legend>
        <h2 className="text-sm font-semibold">Bookings</h2>
        <p className="-mt-2 text-xs text-ink-2">Booked, booking rate and cost per booking are counted this way.</p>
        <BookedStageSelect value={v("bookedStage")} pipelines={pipelines} isNew={isNew} problem={pipelineProblem} />
        {pipelines.length > 0 && <PipelinePicker pipelines={pipelines} ignoredValue={v("ignoredPipelines")} bookedValue={v("bookedStage")} />}
      </fieldset>

      <fieldset className="card space-y-3 p-4">
        <legend className="sr-only">Targets</legend>
        <h2 className="text-sm font-semibold">Targets</h2>
        <p className="-mt-2 text-xs text-ink-2">The directions compare against these.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input name="cpl" label="Target cost per lead" value={v("cpl")} required placeholder="40" />
          <Input name="monthlyBudget" label="Monthly ad budget" value={v("monthlyBudget")} placeholder="3000" />
          <Input name="minRoas" label="Minimum ROAS (×)" value={v("minRoas")} placeholder="4" />
          <Input name="bookingRate" label="Target booking rate %" value={v("bookingRate")} placeholder="40" />
          <Input name="showRate" label="Target show rate %" value={v("showRate")} placeholder="70" />
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <button name="intent" value="save" className="btn btn-primary" disabled={pending}>
          {isNew ? "Add client" : "Save changes"}
        </button>
        <button name="intent" value="test" className="btn" disabled={pending}>
          Test connections
        </button>
        {!isNew && (
          <button
            name="intent"
            value="delete"
            className="btn btn-danger ml-auto"
            disabled={pending}
            formNoValidate
            onClick={(e) => {
              if (!confirm(`Remove ${initial.name} from Pulse? This doesn't touch their ad accounts or GHL.`)) e.preventDefault();
            }}
          >
            Remove client
          </button>
        )}
        {pending && <span className="text-xs text-ink-2">Working…</span>}
      </div>

      {!pending && state.results && (
        <div className="card p-4">
          <Results results={state.results} />
        </div>
      )}
      {!pending && state.message && <Result ok={state.ok} message={state.message} />}
    </form>
  );
}
