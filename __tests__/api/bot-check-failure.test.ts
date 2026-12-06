// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Nodemailer is replaced so no real email is ever sent.
const { sendMail, createTransport } = vi.hoisted(() => {
  const sendMail = vi.fn();
  const createTransport = vi.fn(() => ({ sendMail }));
  return { sendMail, createTransport };
});
vi.mock("nodemailer", () => ({ default: { createTransport } }));

import { POST } from "@/app/api/bot-check-failure/route";
import {
  ALERT_THROTTLE_MS,
  describeBotCheckError,
  resetBotCheckAlertThrottle,
} from "@/lib/botCheckAlert";

const ADMIN = "admin@webequate.com";
const CLIENT_TO = "client@example.com";
const CLIENT_CC = "client-cc@example.com";

const report = {
  errorCode: "110200",
  name: "Alice",
  email: "alice@example.com",
  website: "",
  page: "/contact",
};

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost/api/bot-check-failure", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 TestBrowser",
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );

const lastMail = () => sendMail.mock.calls.at(-1)?.[0];

beforeEach(() => {
  resetBotCheckAlertThrottle();
  vi.stubEnv("ADMIN_EMAIL_TO", ADMIN);
  // The site's normal contact recipients: alerts must never go here.
  vi.stubEnv("EMAIL_TO", CLIENT_TO);
  vi.stubEnv("EMAIL_CC", CLIENT_CC);
  vi.stubEnv("EMAIL_FROM", "site@webequate.com");
  vi.stubEnv("GMAIL_USER", "sender@gmail.com");
  vi.stubEnv("GMAIL_APP_PASS", "app-pass");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://webequate.com");
  sendMail.mockResolvedValue({ messageId: "abc" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  sendMail.mockReset();
  createTransport.mockClear();
});

describe("POST /api/bot-check-failure", () => {
  // ── recipient ─────────────────────────────────────────────────────────────
  it("emails the alert to ADMIN_EMAIL_TO only, never the site's own recipients", async () => {
    const res = await post(report);

    expect(res.status).toBe(200);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = lastMail();
    expect(mail.to).toBe(ADMIN);
    expect(mail.cc).toBeUndefined();
    expect(mail.bcc).toBeUndefined();
    expect(JSON.stringify(mail)).not.toContain(CLIENT_TO);
    expect(JSON.stringify(mail)).not.toContain(CLIENT_CC);
  });

  it("sends nothing when ADMIN_EMAIL_TO is not set, even though EMAIL_TO is", async () => {
    vi.stubEnv("ADMIN_EMAIL_TO", "");

    const res = await post(report);

    expect(res.status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
  });

  // ── content ───────────────────────────────────────────────────────────────
  it("explains what happened and includes the visitor's details", async () => {
    await post(report);

    const mail = lastMail();
    expect(mail.subject).toBe(
      "webequate.com: a visitor couldn't pass the spam check"
    );
    expect(mail.text).toContain("Error code: 110200");
    expect(mail.text).toContain(describeBotCheckError("110200"));
    expect(mail.text).toContain("Page: /contact");
    expect(mail.text).toContain("Browser: Mozilla/5.0 TestBrowser");
    expect(mail.text).toContain("Visitor name: Alice");
    expect(mail.text).toContain("Visitor email: alice@example.com");
  });

  it("sets Reply-To to the visitor so replying writes to them", async () => {
    await post(report);
    expect(lastMail().replyTo).toBe("alice@example.com");
  });

  it("drops an invalid visitor email instead of using it for Reply-To", async () => {
    await post({ ...report, email: "not-an-email" });

    const mail = lastMail();
    expect(mail.replyTo).toBeUndefined();
    expect(mail.text).toContain("Visitor email: not entered");
  });

  it("never includes a visitor message, even if one is sent", async () => {
    await post({ ...report, message: "Buy cheap pills" });
    expect(JSON.stringify(lastMail())).not.toContain("Buy cheap pills");
  });

  it("strips line breaks and caps long values", async () => {
    await post({
      ...report,
      name: "Alice\r\nBcc: victim@example.com",
      errorCode: "x".repeat(500),
    });

    const mail = lastMail();
    expect(mail.text).toContain("Visitor name: Alice Bcc: victim@example.com");
    expect(mail.text).not.toContain("\r");
    expect(mail.text).toContain(`Error code: ${"x".repeat(40)}\n`);
  });

  // ── abuse protection ──────────────────────────────────────────────────────
  it("ignores reports with the honeypot filled in", async () => {
    const res = await post({ ...report, website: "http://spam.example" });

    expect(res.status).toBe(200);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("ignores reports without an error code", async () => {
    await post({ ...report, errorCode: "" });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("rejects a body that isn't JSON", async () => {
    const res = await post("not json");
    expect(res.status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("sends at most one alert per 30 minutes and counts the ones it held back", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));

    await post(report);
    await post(report);
    await post(report);
    expect(sendMail).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + ALERT_THROTTLE_MS);
    await post(report);

    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(lastMail().text).toContain(
      "2 more failure(s) since the previous alert were not emailed"
    );
  });

  it("doesn't start the 30-minute wait if Gmail rejects the alert", async () => {
    sendMail.mockRejectedValueOnce(new Error("SMTP down"));

    const failed = await post(report);
    expect(failed.status).toBe(200);

    await post(report);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});

describe("describeBotCheckError", () => {
  it.each([
    ["110200", "not on the allowed list"],
    ["110100", "Invalid Turnstile site key"],
    ["600010", "challenge failed"],
    ["300030", "challenge failed"],
    ["script-load-failed", "could not load"],
    ["no-response", "never finished"],
    ["999999", "Unrecognised error code"],
  ])("explains %s", (code, phrase) => {
    expect(describeBotCheckError(code)).toContain(phrase);
  });
});
