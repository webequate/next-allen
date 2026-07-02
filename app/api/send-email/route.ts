import { NextResponse } from "next/server";
import { ContactForm } from "@/interfaces/ContactForm";
import { sendContactEmail } from "@/lib/email";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function validate(formData: ContactForm) {
  const errors: string[] = [];

  if (!formData.name?.trim()) errors.push("Name is required");
  if (!formData.email?.match(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)) {
    errors.push("Valid email is required");
  }
  if (!formData.subject?.trim()) errors.push("Subject is required");
  if (!formData.message?.trim()) errors.push("Message is required");

  return errors;
}

async function verifyTurnstile(
  token: string,
  remoteip?: string | null
): Promise<boolean> {
  const body = new URLSearchParams({
    secret: process.env.TURNSTILE_SECRET_KEY ?? "",
    response: token,
  });
  if (remoteip) body.append("remoteip", remoteip);

  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    { method: "POST", body }
  );
  const data = await response.json();
  return data.success === true;
}

export async function POST(request: Request) {
  try {
    const formData: ContactForm = await request.json();

    // Honeypot: return a fake success so bots don't learn they were detected
    if (formData.website) {
      return NextResponse.json({ message: "Email sent successfully!" });
    }

    if (!formData.turnstileToken) {
      return NextResponse.json(
        { message: "Bot verification failed" },
        { status: 400 }
      );
    }

    const remoteip =
      request.headers.get("CF-Connecting-IP") ??
      request.headers.get("X-Forwarded-For");
    const turnstileValid = await verifyTurnstile(
      formData.turnstileToken,
      remoteip
    );
    if (!turnstileValid) {
      return NextResponse.json(
        { message: "Bot verification failed" },
        { status: 400 }
      );
    }

    const errors = validate(formData);
    if (errors.length) {
      return NextResponse.json(
        { message: "Validation failed", errors },
        { status: 400 }
      );
    }

    await sendContactEmail(formData);
    return NextResponse.json({ message: "Email sent successfully!" });
  } catch (error: any) {
    const devDetails =
      process.env.NODE_ENV !== "production" ? error?.message : undefined;
    return NextResponse.json(
      { message: "Error sending email.", error: devDetails },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, route: "send-email" });
}
