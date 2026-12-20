import Link from "next/link";
import { Suspense } from "react";
import { ClientNav } from "@/components/ClientNav";
import { ThemeSwitch } from "@/components/ThemeSwitch";

/** The team's pages: Pulse's menu, behind the team login. */
export default function TeamLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
              <rect width="24" height="24" rx="6" fill="var(--ink)" />
              <path d="M4 13h4l2-5 4 9 2-4h4" fill="none" stroke="var(--surface)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Pulse
          </Link>
          <nav className="order-last -mx-2.5 flex w-[calc(100%+1.25rem)] items-center gap-1 overflow-x-auto whitespace-nowrap text-sm *:shrink-0 md:order-none md:mx-0 md:w-auto md:flex-1">
            <Link href="/today" className="rounded-md px-2.5 py-1.5 font-medium text-ink hover:bg-hover">
              Today
            </Link>
            <Link href="/" className="rounded-md px-2.5 py-1.5 text-ink-2 hover:bg-hover hover:text-ink">
              All clients
            </Link>
            <Suspense fallback={null}>
              <ClientNav />
            </Suspense>
          </nav>
          <Link href="/settings" className="ml-auto flex items-center gap-1.5 rounded-md md:ml-0 px-2.5 py-1.5 text-sm text-ink-2 hover:bg-hover hover:text-ink">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
            Settings
          </Link>
          <ThemeSwitch />
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-6">{children}</main>
    </>
  );
}
