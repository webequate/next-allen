import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "@/app/api/send-email/route";

// ── mock sendContactEmail so tests don't hit real SMTP ────────────────────────

const { mockSendContactEmail } = vi.hoisted(() => ({
  mockSendContactEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/email", () => ({
  sendContactEmail: mockSendContactEmail,
}));

// ── helpers ───────────────────────────────────────────────────────────────────

function makeRequest(body: Record<string, unknown>): Request {
  return new Request("http://localhost/api/send-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validBody = {
  name: "Alice",
  email: "alice@example.com",
  subject: "Hello",
  message: "Test message",
  website: "",
  turnstileToken: "test-token",
};

// ── tests ─────────────────────────────────────────────────────────────────────

describe("POST /api/send-email", () => {
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockSendContactEmail.mockClear();
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-turnstile-secret");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://allenhaydenjohnson.com");
    // Stub the Cloudflare siteverify call; individual tests override as needed.
    // Answers like Cloudflare: solved on this site for the contact action.
    mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        hostname: "allenhaydenjohnson.com",
        action: "contact",
      }),
    });
    vi.stubGlobal("fetch", mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe("honeypot", () => {
    it("returns 200 silently when the honeypot field is filled", async () => {
      const res = await POST(makeRequest({ ...validBody, website: "http://spam.com" }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.message).toBe("Email sent successfully!");
    });

    it("does NOT call sendContactEmail when the honeypot is filled", async () => {
      await POST(makeRequest({ ...validBody, website: "filled" }));
      expect(mockSendContactEmail).not.toHaveBeenCalled();
    });
  });

  describe("turnstile", () => {
    it("returns 400 when no token is present", async () => {
      const { turnstileToken: _turnstileToken, ...body } = validBody;
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(400);
      expect(mockSendContactEmail).not.toHaveBeenCalled();
    });

    it("returns 400 when Cloudflare verification fails", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: false }),
      });
      const res = await POST(makeRequest(validBody));
      expect(res.status).toBe(400);
      expect(mockSendContactEmail).not.toHaveBeenCalled();
    });

    it("calls the Cloudflare siteverify endpoint with the token", async () => {
      await POST(makeRequest(validBody));
      expect(mockFetch).toHaveBeenCalledWith(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        expect.objectContaining({ method: "POST" })
      );
      const body = mockFetch.mock.calls[0][1].body as URLSearchParams;
      expect(body.get("response")).toBe("test-token");
    });
  });

  describe("validation", () => {
    it("returns 400 when name is missing", async () => {
      const res = await POST(makeRequest({ ...validBody, name: "" }));
      expect(res.status).toBe(400);
    });

    it("returns 400 when email is invalid", async () => {
      const res = await POST(makeRequest({ ...validBody, email: "not-an-email" }));
      expect(res.status).toBe(400);
    });

    it("returns 400 when subject is missing", async () => {
      const res = await POST(makeRequest({ ...validBody, subject: "" }));
      expect(res.status).toBe(400);
    });

    it("returns 400 when message is missing", async () => {
      const res = await POST(makeRequest({ ...validBody, message: "" }));
      expect(res.status).toBe(400);
    });
  });

  describe("successful submission", () => {
    it("returns 200 with success message for a valid submission", async () => {
      const res = await POST(makeRequest(validBody));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.message).toBe("Email sent successfully!");
    });

    it("calls sendContactEmail with the submitted form data", async () => {
      await POST(makeRequest(validBody));
      expect(mockSendContactEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Alice",
          email: "alice@example.com",
          subject: "Hello",
          message: "Test message",
        })
      );
    });
  });

  describe("error handling", () => {
    it("returns 500 when sendContactEmail throws", async () => {
      mockSendContactEmail.mockRejectedValueOnce(new Error("SMTP failure"));
      const res = await POST(makeRequest(validBody));
      expect(res.status).toBe(500);
    });
  });
});
