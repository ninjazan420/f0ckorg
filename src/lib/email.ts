import nodemailer from "nodemailer";
import { renderEmailLayout } from "@/lib/email-template";

// Email configuration
const createTransporter = () => {
  // For development, you can use a service like Gmail or a test service
  // For production, configure with your actual SMTP settings
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: parseInt(process.env.SMTP_PORT || "587"),
    secure: process.env.SMTP_SECURE === "true", // true for 465, false for other ports
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    tls: {
      rejectUnauthorized: process.env.NODE_ENV === "production",
    },
  });
};

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

/**
 * Plain-text alternative for multipart mails. Tags are stripped until the
 * string stops changing, so nested or partial markup cannot leave a tag
 * fragment behind.
 */
function htmlToPlainText(html: string): string {
  let text = html;
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(/<[^>]*>/g, " ");
  }
  return text.replace(/\s+/g, " ").trim();
}

export const sendEmail = async (options: EmailOptions): Promise<void> => {
  try {
    const transporter = createTransporter();

    const mailOptions = {
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text || htmlToPlainText(options.html), // Strip HTML for text version
    };

    const info = await transporter.sendMail(mailOptions);
    console.log("Email sent successfully:", info.messageId);
  } catch (error) {
    console.error("Error sending email:", error);
    throw new Error("Failed to send email");
  }
};

// Email templates (modern shared f0ck.org layout — see email-template.ts)
export const getPasswordResetEmailTemplate = (
  resetUrl: string,
  username: string,
) => {
  const year = new Date().getFullYear();
  return {
    subject: "Reset your f0ck.org password",
    html: renderEmailLayout({
      title: "Reset your password",
      preheader: "A password reset was requested for your f0ck.org account. Link valid for 60 minutes.",
      eyebrow: "Security notification",
      intro: `Hi ${username}, we received a request to reset the password for your f0ck.org account. Choose a new password using the button below.`,
      details: [
        { label: "Account", value: username },
        { label: "Link valid for", value: "60 minutes" },
      ],
      cta: { label: "Choose a new password", url: resetUrl },
      showCtaUrl: true,
      footnote:
        "If you did not request this, ignore this message — your password stays unchanged. Never share this link with anyone.",
    }),
    text: [
      "Security notification — f0ck.org",
      "",
      `Hi ${username},`,
      "",
      "We received a request to reset the password for your f0ck.org account.",
      "Open this link to choose a new password (valid for 60 minutes):",
      resetUrl,
      "",
      "If you did not request this, ignore this message and your password stays unchanged.",
      `© ${year} f0ck.org`,
    ].join("\n"),
  };
};

// Welcome email template
export const getWelcomeEmailTemplate = (
  username: string,
  loginUrl: string,
) => {
  const year = new Date().getFullYear();
  const features = [
    ["Upload", "Images, GIFs and videos with tags"],
    ["Pools", "Organize your favourite posts into collections"],
    ["Comments", "Join the conversation (with @mention autofill)"],
    ["Premium", "Optional upgrades: styling, larger uploads, API keys"],
  ];
  const featureHtml = `<div style="margin:16px 0;border:1px solid #27272a;border-radius:16px;overflow:hidden;">${features
    .map(
      ([title, desc], index) =>
        `<div style="padding:12px 16px;${index > 0 ? "border-top:1px solid #27272a;" : ""}background-color:#141417;"><div style="font-size:13px;font-weight:700;color:#f4f4f5;">${title}</div><div style="font-size:12px;color:#a1a1aa;margin-top:2px;">${desc}</div></div>`,
    )
    .join("")}</div>`;
  return {
    subject: "Welcome to f0ck.org",
    html: renderEmailLayout({
      title: "Welcome aboard!",
      preheader: "Your f0ck.org account is ready — here's what you can do.",
      eyebrow: "Account ready",
      intro: `Hey ${username}, your f0ck.org account is ready. Here is what you can do right away:`,
      bodyHtml: featureHtml,
      cta: { label: "Start exploring", url: loginUrl },
      footnote:
        "You can update your email, privacy settings and password anytime in your account settings.",
    }),
    text: [
      "Welcome to f0ck.org!",
      "",
      `Hey ${username},`,
      "",
      "Your account is ready. Here's what you can do:",
      ...features.map(([title, desc]) => `- ${title}: ${desc}`),
      "",
      `Start exploring: ${loginUrl}`,
      `© ${year} f0ck.org`,
    ].join("\n"),
  };
};

