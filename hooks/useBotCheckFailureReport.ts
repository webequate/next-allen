import { useCallback, useEffect, useRef } from "react";

/** Wait this long after the visitor's last keystroke before reporting. */
export const REPORT_DELAY_MS = 3000;

type Visitor = {
  name: string;
  email: string;
  subject: string;
  message: string;
  website?: string; // honeypot, passed through so the server can drop bots
};

/**
 * Tells the server (and so the site administrator) when a visitor who is
 * trying to use the contact form can't pass the spam check.
 *
 * - Only reports once the visitor has typed something, so people who merely
 *   open the page with a blocker don't trigger alerts.
 * - Waits for a pause in typing so the name/email in the alert are complete,
 *   and flushes on page exit in case they leave first.
 * - Reports at most once per page load, and never sends the message text.
 * - If the check recovers before the report goes out, nothing is sent.
 */
const useBotCheckFailureReport = (
  errorCode: string | null,
  visitor: Visitor
) => {
  const sent = useRef(false);
  const latest = useRef({ errorCode, visitor });

  useEffect(() => {
    latest.current = { errorCode, visitor };
  });

  const hasContent = [
    visitor.name,
    visitor.email,
    visitor.subject,
    visitor.message,
  ].some((value) => value.trim() !== "");

  const send = useCallback(() => {
    const { errorCode: code, visitor: v } = latest.current;
    if (sent.current || !code) return;
    if (![v.name, v.email, v.subject, v.message].some((x) => x.trim())) return;
    sent.current = true;
    fetch("/api/bot-check-failure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        errorCode: code,
        name: v.name,
        email: v.email,
        website: v.website ?? "",
        page: window.location.pathname,
      }),
      keepalive: true,
    }).catch(() => {
      // Nothing useful to do if even the report can't be delivered.
    });
  }, []);

  useEffect(() => {
    if (!errorCode || !hasContent || sent.current) return;
    const timer = window.setTimeout(send, REPORT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [errorCode, hasContent, visitor.name, visitor.email, send]);

  useEffect(() => {
    window.addEventListener("pagehide", send);
    return () => window.removeEventListener("pagehide", send);
  }, [send]);
};

export default useBotCheckFailureReport;
