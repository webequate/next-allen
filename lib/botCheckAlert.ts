import { sendAdminEmail } from "@/lib/adminEmail";

/** At most one alert email per this window; later failures are counted. */
export const ALERT_THROTTLE_MS = 30 * 60 * 1000;

export const TURNSTILE_ERROR_DOCS_URL =
  "https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/";

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export type BotCheckFailureReport = {
  errorCode?: unknown;
  name?: unknown;
  email?: unknown;
  page?: unknown;
  website?: unknown; // honeypot, same as the contact form
};

export type BotCheckFailureMeta = {
  siteName: string;
  userAgent?: string | null;
  now?: Date;
};

export type BotCheckAlertResult =
  | "sent"
  | "throttled"
  | "ignored"
  | "not-configured";

/**
 * Plain-English explanation of a Turnstile error code. Codes without a digit
 * prefix are ones ContactForm reports itself.
 */
export function describeBotCheckError(code: string): string {
  switch (code) {
    case "script-load-failed":
      return "Cloudflare's spam-check script could not load in the visitor's browser. Usually an ad blocker, strict privacy settings, a firewall, or a flaky connection.";
    case "no-response":
      return "The spam check never finished or reported an error within 20 seconds. Usually the Cloudflare script is being blocked or is very slow to load.";
    case "unsupported":
      return "Cloudflare says the visitor's browser is not supported by the spam check.";
    case "interactive-timeout":
      return "The visitor was asked to complete a check box but it timed out before they did.";
  }

  if (code === "110100" || code === "110110")
    return "Invalid Turnstile site key. Check NEXT_PUBLIC_TURNSTILE_SITE_KEY for this site. Every visitor is affected.";
  if (code === "110200")
    return "This domain is not on the allowed list for the site key. Add it in the Cloudflare Turnstile dashboard. Every visitor on this domain is affected.";
  if (code === "110500")
    return "The visitor's browser is not supported by the spam check.";
  if (code === "110510")
    return "The browser reported an inconsistent user agent, often caused by a browser extension that spoofs it.";
  if (code.startsWith("11060"))
    return "The challenge timed out, often because the visitor's clock is wrong or the check took too long.";
  if (code.startsWith("11062"))
    return "The visitor did not complete the interactive check in time.";
  if (code === "200100")
    return "The visitor's computer clock is wrong, which breaks the check.";
  if (code.startsWith("100"))
    return "The widget failed to initialise. Reloading the page usually fixes this.";
  if (/^10[2346]/.test(code))
    return "The widget was given invalid parameters. Likely a site configuration problem, not the visitor.";
  if (code.startsWith("300") || code.startsWith("600"))
    return "The challenge failed in the visitor's browser. Cloudflare may have judged it bot-like, or a privacy setting or extension interfered.";
  return "Unrecognised error code. Look it up in Cloudflare's error code list below.";
}

/** Trims, strips control characters (no header injection), caps length. */
function clean(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return (
    value
      // Control characters are matched on purpose: they enable header injection.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .trim()
      .slice(0, max)
  );
}

let lastAlertAt: number | null = null;
let suppressedSinceLastAlert = 0;

/** Test helper: forget throttle state. */
export function resetBotCheckAlertThrottle() {
  lastAlertAt = null;
  suppressedSinceLastAlert = 0;
}

/**
 * Emails the administrator (ADMIN_EMAIL_TO only) that a visitor could not pass
 * the spam check. Never includes the visitor's message, so it cannot be used
 * to get a message through without passing Turnstile.
 *
 * The throttle lives in memory, so on Vercel each server instance throttles on
 * its own. Good enough to stop a flood, not an exact global limit.
 */
export async function handleBotCheckFailure(
  report: BotCheckFailureReport,
  meta: BotCheckFailureMeta
): Promise<BotCheckAlertResult> {
  if (clean(report.website, 500)) return "ignored";

  const errorCode = clean(report.errorCode, 40);
  if (!errorCode) return "ignored";

  if (!process.env.ADMIN_EMAIL_TO?.trim()) return "not-configured";

  const now = meta.now ?? new Date();
  if (lastAlertAt !== null && now.getTime() - lastAlertAt < ALERT_THROTTLE_MS) {
    suppressedSinceLastAlert += 1;
    return "throttled";
  }

  const name = clean(report.name, 100);
  const rawEmail = clean(report.email, 254);
  const email = EMAIL_PATTERN.test(rawEmail) ? rawEmail : "";
  const page = clean(report.page, 200) || "/contact";
  const userAgent = clean(meta.userAgent, 300) || "unknown";

  const lines = [
    `A visitor on ${meta.siteName} couldn't pass the spam check on the contact form, so they could not send a message.`,
    "",
    `What happened: ${describeBotCheckError(errorCode)}`,
    `Error code: ${errorCode}`,
    `When: ${now.toISOString()} (UTC)`,
    `Page: ${page}`,
    `Browser: ${userAgent}`,
    "",
    `Visitor name: ${name || "not entered"}`,
    `Visitor email: ${email || "not entered"}`,
  ];
  if (email) {
    lines.push("", "Reply to this email to write to the visitor directly.");
  }
  if (suppressedSinceLastAlert > 0) {
    lines.push(
      "",
      `${suppressedSinceLastAlert} more failure(s) since the previous alert were not emailed (limit: one alert per 30 minutes).`
    );
  }
  lines.push("", `Cloudflare error codes: ${TURNSTILE_ERROR_DOCS_URL}`);

  const sent = await sendAdminEmail({
    subject: `${meta.siteName}: a visitor couldn't pass the spam check`,
    text: lines.join("\n"),
    replyTo: email || undefined,
  });
  if (!sent) return "not-configured";

  lastAlertAt = now.getTime();
  suppressedSinceLastAlert = 0;
  return "sent";
}
