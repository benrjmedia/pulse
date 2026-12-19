import Link from "next/link";

export default function NotFound() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-lg font-semibold">Client not found</h1>
      <p className="mt-1 text-sm text-ink-2">It may have been renamed or removed in Settings.</p>
      <Link href="/" className="mt-4 inline-block text-sm underline">Back to all clients</Link>
    </div>
  );
}
