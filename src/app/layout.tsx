import type { Metadata } from "next";
import { THEME_SCRIPT } from "@/components/ThemeSwitch";
import "./globals.css";

export const metadata: Metadata = {
  title: "Pulse · Ads × GHL",
  description: "Meta + Google Ads joined to GoHighLevel outcomes, with directions for the team.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets data-theme before React hydrates, hence suppressHydrationWarning.
    <html lang="en-GB" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
      </body>
    </html>
  );
}
