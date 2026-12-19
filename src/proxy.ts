import { NextResponse, type NextRequest } from "next/server";

/**
 * Simple team login: set DASHBOARD_PASSWORD (and optionally DASHBOARD_USER) and the
 * browser asks for it. Leave it unset for local development.
 */
export function proxy(request: NextRequest) {
  // Vercel Cron can't log in; the cron route checks CRON_SECRET itself.
  if (request.nextUrl.pathname.startsWith("/api/cron/")) return NextResponse.next();
  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) return NextResponse.next();
  const user = process.env.DASHBOARD_USER || "team";
  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const [u, p] = atob(header.slice(6)).split(":");
    if (u === user && p === password) return NextResponse.next();
  }
  return new NextResponse("Login required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Pulse", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
