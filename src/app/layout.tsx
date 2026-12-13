import type { Metadata } from "next";
import Link from "next/link";
import { clients } from "@/config/clients";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pulse · Ads × GHL",
  description: "Meta + Google Ads joined to GoHighLevel outcomes, with directions for the team.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-GB" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-3">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <rect width="24" height="24" rx="6" fill="var(--ink)" />
                <path d="M4 13h4l2-5 4 9 2-4h4" fill="none" stroke="var(--surface)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Pulse
            </Link>
            <nav className="flex flex-1 items-center gap-1 overflow-x-auto text-sm">
              <Link href="/" className="rounded-md px-2.5 py-1.5 text-ink-2 hover:bg-hover hover:text-ink">
                All clients
              </Link>
              {clients.map((c) => (
                <Link
                  key={c.slug}
                  href={`/clients/${c.slug}`}
                  className="whitespace-nowrap rounded-md px-2.5 py-1.5 text-ink-2 hover:bg-hover hover:text-ink"
                >
                  {c.name}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-6">{children}</main>
      </body>
    </html>
  );
}
