// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { sendMail, createTransport } = vi.hoisted(() => {
  const sendMail = vi.fn();
  const createTransport = vi.fn(() => ({ sendMail }));
  return { sendMail, createTransport };
});
vi.mock("nodemailer", () => ({ default: { createTransport } }));

import { sendAdminEmail } from "@/lib/adminEmail";

const CLIENT_TO = "client@example.com";
const CLIENT_CC = "client-cc@example.com";
const message = { subject: "Alert", text: "Something failed" };

beforeEach(() => {
  // The site's normal contact recipients (the client, on client sites).
  vi.stubEnv("EMAIL_TO", CLIENT_TO);
  vi.stubEnv("EMAIL_CC", CLIENT_CC);
  vi.stubEnv("EMAIL_FROM", "site@webequate.com");
  vi.stubEnv("GMAIL_USER", "sender@gmail.com");
  vi.stubEnv("GMAIL_APP_PASS", "app-pass");
  sendMail.mockResolvedValue({ messageId: "abc" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  sendMail.mockReset();
  createTransport.mockClear();
});

describe("sendAdminEmail", () => {
  it("sends to ADMIN_EMAIL_TO with no CC or BCC", async () => {
    vi.stubEnv("ADMIN_EMAIL_TO", "admin@webequate.com");

    expect(await sendAdminEmail(message)).toBe(true);

    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe("admin@webequate.com");
    expect(mail.cc).toBeUndefined();
    expect(mail.bcc).toBeUndefined();
    expect(mail.from).toBe("site@webequate.com");
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["blank", "   "],
  ])(
    "never falls back to the client's EMAIL_TO when ADMIN_EMAIL_TO is %s",
    async (_label, value) => {
      vi.stubEnv("ADMIN_EMAIL_TO", value);

      expect(await sendAdminEmail(message)).toBe(false);
      expect(sendMail).not.toHaveBeenCalled();
    }
  );

  it("sends nothing when Gmail credentials are missing", async () => {
    vi.stubEnv("ADMIN_EMAIL_TO", "admin@webequate.com");
    vi.stubEnv("GMAIL_APP_PASS", "");

    expect(await sendAdminEmail(message)).toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
