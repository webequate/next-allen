import nodemailer from "nodemailer";

type AdminEmail = {
  subject: string;
  text: string;
  replyTo?: string;
};

/**
 * Sends an operational message (failures, alerts) to the site administrator.
 *
 * Goes ONLY to ADMIN_EMAIL_TO. It deliberately never falls back to EMAIL_TO or
 * EMAIL_CC: on client sites those are the client's addresses, and admin
 * messages must never reach them. If ADMIN_EMAIL_TO is unset, nothing is sent.
 *
 * Returns true if the message was handed to Gmail.
 */
export async function sendAdminEmail({
  subject,
  text,
  replyTo,
}: AdminEmail): Promise<boolean> {
  const to = process.env.ADMIN_EMAIL_TO?.trim();
  if (!to) return false;

  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASS;
  if (!user || !pass) return false;

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || user,
    to,
    replyTo,
    subject,
    text,
  });
  return true;
}
