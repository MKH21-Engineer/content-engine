import { NextResponse, type NextRequest } from "next/server";

// M0 auth stub: single-operator HTTP Basic auth on /admin and /api (except /api/health).
// Replace with real auth before any public deployment.
export function middleware(req: NextRequest) {
  const user = process.env.ADMIN_USER;
  const pass = process.env.ADMIN_PASSWORD;
  if (!user || !pass) {
    return new NextResponse("Admin auth is not configured (set ADMIN_USER / ADMIN_PASSWORD).", { status: 503 });
  }
  const header = req.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    const [u, p] = atob(encoded).split(":");
    if (u === user && p === pass) return NextResponse.next();
  }
  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="content-engine"' },
  });
}

export const config = {
  matcher: ["/admin/:path*", "/api/((?!health).*)"],
};
