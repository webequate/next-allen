import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ContactForm, { BOT_CHECK_TIMEOUT_MS } from "@/components/ContactForm";
import { REPORT_DELAY_MS } from "@/hooks/useBotCheckFailureReport";
import { resetSpy } from "@/__tests__/mocks/react-turnstile";

// The real Turnstile widget needs Cloudflare's script, which never loads in
// jsdom. Swap in a stub whose buttons simulate each outcome.
vi.mock(
  "@marsidev/react-turnstile",
  () => import("@/__tests__/mocks/react-turnstile")
);

type User = ReturnType<typeof userEvent.setup>;

const sendButton = () => screen.getByRole("button", { name: "Send Message" });

const click = (user: User, name: string) =>
  user.click(screen.getByRole("button", { name }));

const setupWithTimers = () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  return userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
};

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const reportCalls = (spy: ReturnType<typeof vi.fn>) =>
  spy.mock.calls.filter(([url]) => url === "/api/bot-check-failure");

const stubReportFetch = () => {
  const spy = vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ ok: true }),
  });
  vi.stubGlobal("fetch", spy);
  return spy;
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSpy.mockClear();
});

describe("ContactForm when the spam check fails", () => {
  it("shows an explanation and a Try again button when Turnstile reports an error", async () => {
    const user = userEvent.setup();
    render(<ContactForm />);
    expect(screen.queryByText(/couldn't complete the spam check/)).toBeNull();

    await click(user, "Simulate bot check error");

    expect(
      screen.getByText(/couldn't complete the spam check/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" })
    ).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it("shows the explanation when Cloudflare's script fails to load", async () => {
    const user = userEvent.setup();
    render(<ContactForm />);

    await click(user, "Simulate script load failure");

    expect(
      screen.getByText(/couldn't complete the spam check/)
    ).toBeInTheDocument();
  });

  it("Try again clears the explanation and lets the visitor pass the check", async () => {
    const user = userEvent.setup();
    render(<ContactForm />);
    await click(user, "Simulate bot check error");

    await click(user, "Try again");
    expect(screen.queryByText(/couldn't complete the spam check/)).toBeNull();

    await click(user, "Simulate bot check pass");
    expect(sendButton()).toBeEnabled();
  });

  it("treats a check that never answers as failed after the timeout", async () => {
    // No shouldAdvanceTime here: real time leaking in could cross the 1ms margin below.
    vi.useFakeTimers();
    render(<ContactForm />);

    await advance(BOT_CHECK_TIMEOUT_MS - 1);
    expect(screen.queryByText(/couldn't complete the spam check/)).toBeNull();

    await advance(1);
    expect(
      screen.getByText(/couldn't complete the spam check/)
    ).toBeInTheDocument();
  });

  it("does not time out once the check has passed", async () => {
    const user = setupWithTimers();
    render(<ContactForm />);
    await click(user, "Simulate bot check pass");

    await advance(BOT_CHECK_TIMEOUT_MS * 2);

    expect(screen.queryByText(/couldn't complete the spam check/)).toBeNull();
    expect(sendButton()).toBeEnabled();
  });

  it("does not time out while the visitor is being shown an interactive check", async () => {
    const user = setupWithTimers();
    render(<ContactForm />);
    await click(user, "Simulate interactive check shown");

    await advance(BOT_CHECK_TIMEOUT_MS * 2);

    expect(screen.queryByText(/couldn't complete the spam check/)).toBeNull();
  });

  it("reports the failure with the visitor's name and email, but not their message", async () => {
    const user = setupWithTimers();
    const spy = stubReportFetch();
    render(<ContactForm />);

    await click(user, "Simulate bot check error");
    await user.type(screen.getByLabelText("Name"), "Alice");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await user.type(screen.getByLabelText("Message"), "Hello there");
    expect(reportCalls(spy)).toHaveLength(0); // waits for a pause in typing

    await advance(REPORT_DELAY_MS);

    const calls = reportCalls(spy);
    expect(calls).toHaveLength(1);
    const [, init] = calls[0];
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body)).toEqual({
      errorCode: "110200",
      name: "Alice",
      email: "alice@example.com",
      website: "",
      page: "/",
    });
    expect(init.body).not.toContain("Hello there");
  });

  it("does not report a failure if the visitor never starts filling in the form", async () => {
    const user = setupWithTimers();
    const spy = stubReportFetch();
    render(<ContactForm />);

    await click(user, "Simulate bot check error");
    await advance(REPORT_DELAY_MS * 10);

    expect(reportCalls(spy)).toHaveLength(0);
  });

  it("does not report if the check recovers before the report is sent", async () => {
    const user = setupWithTimers();
    const spy = stubReportFetch();
    render(<ContactForm />);

    await click(user, "Simulate bot check error");
    await user.type(screen.getByLabelText("Name"), "Alice");
    await click(user, "Try again");
    await click(user, "Simulate bot check pass");
    await advance(REPORT_DELAY_MS * 10);

    expect(reportCalls(spy)).toHaveLength(0);
  });

  it("reports at most once per page load", async () => {
    const user = setupWithTimers();
    const spy = stubReportFetch();
    render(<ContactForm />);

    await click(user, "Simulate bot check error");
    await user.type(screen.getByLabelText("Name"), "Alice");
    await advance(REPORT_DELAY_MS);

    await click(user, "Try again");
    await click(user, "Simulate bot check error");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    await advance(REPORT_DELAY_MS);

    expect(reportCalls(spy)).toHaveLength(1);
  });

  it("sends the report straight away if the visitor leaves the page first", async () => {
    const user = setupWithTimers();
    const spy = stubReportFetch();
    render(<ContactForm />);

    await click(user, "Simulate bot check error");
    await user.type(screen.getByLabelText("Email"), "alice@example.com");
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(reportCalls(spy)).toHaveLength(1);
  });
});
