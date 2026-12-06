import { NextResponse } from "next/server";
import { handleBotCheckFailure } from "@/lib/botCheckAlert";

// Called by ContactForm when a visitor can't pass the Turnstile spam check,
// so the site administrator (ADMIN_EMAIL_TO) finds out. See lib/botCheckAlert.ts.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function siteName(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) {
    try {
      return new URL(configured).hostname;
    } catch {
      // fall through to the request host
    }
  }
  return request.headers.get("host") ?? "website";
}

export async function POST(request: Request) {
  let report: unknown;
  try {
    report = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!report || typeof report !== "object") {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  try {
    await handleBotCheckFailure(report, {
      siteName: siteName(request),
      userAgent: request.headers.get("user-agent"),
    });
  } catch (e) {
    console.error("bot-check-failure alert could not be sent", e);
  }
  // Same answer whatever happened: the visitor's browser doesn't need to know.
  return NextResponse.json({ ok: true });
}
