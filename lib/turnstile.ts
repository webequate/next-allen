// Server-side Cloudflare Turnstile verification for the contact form.
// Follows Cloudflare's checklist: siteverify from the backend only, with a
// timeout, failing closed; reject missing or oversized tokens; require
// success, the expected action, and a hostname we serve.

export const TURNSTILE_ACTION = "contact";
export const MAX_TOKEN_LENGTH = 2048;
export const SITEVERIFY_TIMEOUT_MS = 10000;
export const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// Cloudflare's documented test secrets (always pass / always fail / already
// spent). Their responses carry a placeholder hostname and no real action, so
// the hostname and action checks are skipped for them.
const TEST_SECRET = /^[123]x0{30,}AA$/;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** "example.com" -> ["example.com", "www.example.com"], and vice versa. */
function withWwwTwin(host: string): string[] {
  return host.startsWith("www.")
    ? [host, host.slice(4)]
    : [host, `www.${host}`];
}

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = value.includes("://") ? value : `https://${value}`;
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Host the request arrived on (Vercel sets x-forwarded-host). */
export function requestHost(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0];
  return hostOf(forwarded?.trim() || request.headers.get("host"));
}

/**
 * Hostnames a token may have been solved on: TURNSTILE_ALLOWED_HOSTNAMES if
 * set (comma-separated), plus the site's own URL and the host the request
 * arrived on, each with its www twin. Including the request host means a
 * missing or stale NEXT_PUBLIC_SITE_URL can't lock every visitor out, while a
 * token solved on a different site is still rejected. localhost is never
 * allowed in production.
 */
export function allowedHostnames(currentHost?: string | null): Set<string> {
  const hosts = new Set<string>();
  const configured = process.env.TURNSTILE_ALLOWED_HOSTNAMES?.split(",") ?? [];
  for (const entry of configured) {
    const host = hostOf(entry.trim());
    if (host) hosts.add(host);
  }
  for (const source of [process.env.NEXT_PUBLIC_SITE_URL, currentHost]) {
    const host = hostOf(source);
    if (host) withWwwTwin(host).forEach((h) => hosts.add(h));
  }
  if (process.env.NODE_ENV === "production") {
    LOCAL_HOSTS.forEach((h) => hosts.delete(h));
  }
  return hosts;
}

type SiteverifyResponse = {
  success?: boolean;
  hostname?: string;
  action?: string;
  "error-codes"?: string[];
};

/**
 * Returns true only if Cloudflare confirms the token. Any problem (missing
 * secret, bad token, timeout, network error, unexpected action or hostname)
 * returns false, so the caller rejects the submission.
 */
export async function verifyTurnstile(
  token: unknown,
  remoteip?: string | null,
  currentHost?: string | null
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return false;
  if (typeof token !== "string" || !token || token.length > MAX_TOKEN_LENGTH) {
    return false;
  }

  const body = new URLSearchParams({ secret, response: token });
  if (remoteip) body.append("remoteip", remoteip.split(",")[0].trim());

  let data: SiteverifyResponse;
  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    if (!res.ok) return false;
    data = await res.json();
  } catch {
    return false;
  }

  if (data.success !== true) return false;
  if (TEST_SECRET.test(secret)) return true;

  if (data.action !== TURNSTILE_ACTION) return false;
  const solvedOn = hostOf(data.hostname);
  return !!solvedOn && allowedHostnames(currentHost).has(solvedOn);
}
