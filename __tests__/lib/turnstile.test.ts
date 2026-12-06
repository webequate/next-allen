// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  MAX_TOKEN_LENGTH,
  SITEVERIFY_TIMEOUT_MS,
  SITEVERIFY_URL,
  TURNSTILE_ACTION,
  allowedHostnames,
  requestHost,
  verifyTurnstile,
} from "@/lib/turnstile";

const REAL_SECRET = "0x4AAAAAAAreal-secret";
const TEST_PASS_SECRET = "1x0000000000000000000000000000000AA";

// Stands in for Cloudflare's siteverify endpoint.
const stubCloudflare = (
  data: Record<string, unknown>,
  init: { ok?: boolean } = {}
) => {
  const spy = vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    json: () => Promise.resolve(data),
  });
  vi.stubGlobal("fetch", spy);
  return spy;
};

const verified = (overrides: Record<string, unknown> = {}) => ({
  success: true,
  hostname: "example.com",
  action: TURNSTILE_ACTION,
  ...overrides,
});

beforeEach(() => {
  vi.stubEnv("TURNSTILE_SECRET_KEY", REAL_SECRET);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.com");
  vi.stubEnv("TURNSTILE_ALLOWED_HOSTNAMES", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("verifyTurnstile", () => {
  it("accepts a token Cloudflare verifies for this site and action", async () => {
    const spy = stubCloudflare(verified());

    expect(await verifyTurnstile("tok", "203.0.113.7")).toBe(true);

    const [url, init] = spy.mock.calls[0];
    expect(url).toBe(SITEVERIFY_URL);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const params = init.body as URLSearchParams;
    expect(params.get("secret")).toBe(REAL_SECRET);
    expect(params.get("response")).toBe("tok");
    expect(params.get("remoteip")).toBe("203.0.113.7");
  });

  it("sends only the visitor's IP when X-Forwarded-For holds a list", async () => {
    const spy = stubCloudflare(verified());
    await verifyTurnstile("tok", "203.0.113.7, 10.0.0.1");
    expect((spy.mock.calls[0][1].body as URLSearchParams).get("remoteip")).toBe(
      "203.0.113.7"
    );
  });

  // ── token ─────────────────────────────────────────────────────────────────
  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["not a string", 12345],
    ["oversized", "x".repeat(MAX_TOKEN_LENGTH + 1)],
  ])("rejects a %s token without calling Cloudflare", async (_label, token) => {
    const spy = stubCloudflare(verified());
    expect(await verifyTurnstile(token)).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("accepts a token at the maximum length", async () => {
    stubCloudflare(verified());
    expect(await verifyTurnstile("x".repeat(MAX_TOKEN_LENGTH))).toBe(true);
  });

  // ── Cloudflare's answer ───────────────────────────────────────────────────
  it("rejects when Cloudflare says the token is invalid", async () => {
    stubCloudflare(verified({ success: false }));
    expect(await verifyTurnstile("tok")).toBe(false);
  });

  it("rejects when the token was issued for a different action", async () => {
    stubCloudflare(verified({ action: "login" }));
    expect(await verifyTurnstile("tok")).toBe(false);
  });

  it("rejects when the token was solved on a different site", async () => {
    stubCloudflare(verified({ hostname: "another-site.com" }));
    expect(await verifyTurnstile("tok")).toBe(false);
  });

  it("rejects when Cloudflare gives no hostname", async () => {
    stubCloudflare(verified({ hostname: undefined }));
    expect(await verifyTurnstile("tok")).toBe(false);
  });

  it("accepts the www twin of the site's hostname", async () => {
    stubCloudflare(verified({ hostname: "www.example.com" }));
    expect(await verifyTurnstile("tok")).toBe(true);
  });

  it("accepts the host the request arrived on, even if the site URL is unset", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    stubCloudflare(verified({ hostname: "real-domain.com" }));
    expect(await verifyTurnstile("tok", null, "real-domain.com")).toBe(true);
  });

  // ── failing closed ────────────────────────────────────────────────────────
  it("rejects without calling Cloudflare when the secret is missing", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    const spy = stubCloudflare(verified());
    expect(await verifyTurnstile("tok")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects when Cloudflare returns an HTTP error", async () => {
    stubCloudflare(verified(), { ok: false });
    expect(await verifyTurnstile("tok")).toBe(false);
  });

  it("rejects when the network request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await verifyTurnstile("tok")).toBe(false);
  });

  it("asks for a 10-second timeout and rejects when it fires", async () => {
    // AbortSignal.timeout runs on a native timer that fake timers can't
    // drive, so hand out a signal the test aborts itself.
    const controller = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("timed out", "TimeoutError"))
            );
          })
      )
    );

    const result = verifyTurnstile("tok");
    expect(timeout).toHaveBeenCalledWith(SITEVERIFY_TIMEOUT_MS);
    controller.abort();

    expect(await result).toBe(false);
    timeout.mockRestore();
  });

  // ── Cloudflare test keys ──────────────────────────────────────────────────
  it("skips the hostname and action checks for Cloudflare's test secret", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", TEST_PASS_SECRET);
    stubCloudflare({ success: true, hostname: "example.com", action: "" });
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://webequate.com");
    expect(await verifyTurnstile("tok")).toBe(true);
  });

  it("still rejects a failed check with a test secret", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "2x0000000000000000000000000000000AA");
    stubCloudflare({ success: false });
    expect(await verifyTurnstile("tok")).toBe(false);
  });
});

describe("allowedHostnames", () => {
  it("includes the site URL, the request host and their www twins", () => {
    expect([...allowedHostnames("other.example.org")].sort()).toEqual([
      "example.com",
      "other.example.org",
      "www.example.com",
      "www.other.example.org",
    ]);
  });

  it("includes extra hostnames from TURNSTILE_ALLOWED_HOSTNAMES", () => {
    vi.stubEnv("TURNSTILE_ALLOWED_HOSTNAMES", "a.com, https://b.com/path");
    const hosts = allowedHostnames();
    expect(hosts.has("a.com")).toBe(true);
    expect(hosts.has("b.com")).toBe(true);
  });

  it("never allows localhost in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TURNSTILE_ALLOWED_HOSTNAMES", "localhost,127.0.0.1");
    const hosts = allowedHostnames("localhost:3000");
    expect(hosts.has("localhost")).toBe(false);
    expect(hosts.has("127.0.0.1")).toBe(false);
  });

  it("allows localhost outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(allowedHostnames("localhost:5555").has("localhost")).toBe(true);
  });
});

describe("requestHost", () => {
  const req = (headers: Record<string, string>) =>
    new Request("http://internal/api/send-email", { headers });

  it("prefers x-forwarded-host and strips the port", () => {
    expect(
      requestHost(
        req({ "x-forwarded-host": "Example.com:443", host: "internal" })
      )
    ).toBe("example.com");
  });

  it("falls back to the host header", () => {
    expect(requestHost(req({ host: "example.com" }))).toBe("example.com");
  });
});
