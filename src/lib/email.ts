import nodemailer from "nodemailer";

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

// Email templates
export const getPasswordResetEmailTemplate = (
  resetUrl: string,
  username: string,
) => {
  return {
    subject: "Reset Your Password - f0ck.org",
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Reset Your Password</title>
        <style>
          body {
            font-family: 'Geist Mono', monospace, -apple-system, BlinkMacSystemFont, sans-serif;
            line-height: 1.6;
            color: #d1d5db;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            background-color: #030712;
          }
          .container {
            background: #111827;
            padding: 40px;
            border-radius: 16px;
            box-shadow: 0 10px 25px rgba(0,0,0,0.5);
            border: 1px solid #1f2937;
          }
          .header {
            text-align: center;
            margin-bottom: 30px;
          }
          .logo {
            font-size: 32px;
            font-weight: 800;
            background: linear-gradient(135deg, #8B5CF6, #D8B4FE);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            margin-bottom: 10px;
          }
          .title {
            color: #f3f4f6;
            font-size: 24px;
            font-weight: 700;
            margin-top: 10px;
          }
          .button {
            display: inline-block;
            padding: 14px 34px;
            background: linear-gradient(135deg, #7c3aed, #db2777);
            color: white !important;
            text-decoration: none;
            border-radius: 12px;
            font-weight: 700;
            margin: 25px 0;
            box-shadow: 0 4px 15px rgba(124, 58, 237, 0.4);
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          .footer {
            margin-top: 30px;
            padding-top: 20px;
            border-top: 1px solid #374151;
            font-size: 12px;
            color: #9ca3af;
            text-align: center;
          }
          .warning {
            background: rgba(239, 68, 68, 0.1);
            border: 1px solid rgba(239, 68, 68, 0.2);
            padding: 15px;
            border-radius: 8px;
            margin: 20px 0;
            color: #f87171;
            font-size: 13px;
          }
          .link-box {
            background: #1f2937;
            padding: 12px;
            border-radius: 8px;
            word-break: break-all;
            color: #a78bfa;
            font-size: 12px;
            margin-top: 10px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="logo">f0ck.org</div>
            <h1 class="title">Security Notification</h1>
          </div>
          
          <p>Hello <strong>${username}</strong>,</p>
          
          <p>We received a request to reset the password for your account. To maintain account security, please use the following button to choose a new password:</p>
          
          <div style="text-align: center;">
            <a href="${resetUrl}" class="button">Reset Password</a>
          </div>
          
          <div class="warning">
            <strong>Security Notice:</strong> This reset link is valid for 60 minutes only.
            If you did not request this, please secure your email account and ignore this message.
          </div>
          
          <p>If the button doesn't work, copy and paste this URL into your browser:</p>
          <div class="link-box">${resetUrl}</div>
          
          <div class="footer">
            <p>&copy; ${new Date().getFullYear()} f0ck.org. All rights reserved.</p>
            <p>This is an automated security message. Please do not reply.</p>
          </div>
        </div>
      </body>
      </html>
    `,
    text: `
      Security Notification - f0ck.org
      
      Hello ${username},
      
      We received a request to reset the password for your account.
      To maintain account security, please use the following link to choose a new password:
      
      ${resetUrl}
      
      SECURITY NOTICE: This reset link is valid for 60 minutes only.
      If you did not request this, please secure your email account and ignore this message.
      
      © ${new Date().getFullYear()} f0ck.org. All rights reserved.
    `,
  };
};

// Welcome email template
export const getWelcomeEmailTemplate = (
  username: string,
  loginUrl: string,
) => {
  return {
    subject: "Welcome to f0ck.org! 🎉",
    html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Welcome to f0ck.org</title>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            line-height: 1.6;
            color: #d1d5db;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            background-color: #030712;
          }
          .container {
            background: #111827;
            padding: 40px;
            border-radius: 16px;
            border: 1px solid #1f2937;
          }
          .logo {
            font-size: 32px;
            font-weight: 800;
            background: linear-gradient(135deg, #8B5CF6, #D8B4FE);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            text-align: center;
            margin-bottom: 10px;
          }
          .title {
            color: #f3f4f6;
            font-size: 24px;
            font-weight: 700;
            text-align: center;
            margin-top: 10px;
          }
          .button {
            display: inline-block;
            padding: 14px 34px;
            background: linear-gradient(135deg, #7c3aed, #db2777);
            color: white !important;
            text-decoration: none;
            border-radius: 12px;
            font-weight: 700;
            margin: 25px 0;
            box-shadow: 0 4px 15px rgba(124, 58, 237, 0.4);
          }
          .feature {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 10px 0;
            border-bottom: 1px solid #1f2937;
          }
          .feature:last-child { border-bottom: none; }
          .feature-icon { font-size: 20px; }
          .feature-text { color: #d1d5db; font-size: 14px; }
          .footer {
            margin-top: 30px;
            padding-top: 20px;
            border-top: 1px solid #374151;
            font-size: 12px;
            color: #9ca3af;
            text-align: center;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="logo">f0ck.org</div>
          <h1 class="title">Welcome aboard!</h1>
          
          <p>Hey <strong>${username}</strong>,</p>
          <p>Your account is ready. Here's what you can do:</p>
          
          <div class="feature">
            <span class="feature-icon">📤</span>
            <span class="feature-text">Upload images, GIFs, and videos with tags</span>
          </div>
          <div class="feature">
            <span class="feature-icon">🏷️</span>
            <span class="feature-text">Create and organize content with pools</span>
          </div>
          <div class="feature">
            <span class="feature-icon">💬</span>
            <span class="feature-text">Comment and interact with the community</span>
          </div>
          <div class="feature">
            <span class="feature-icon">💎</span>
            <span class="feature-text">Upgrade to Premium for custom styles</span>
          </div>
          
          <div style="text-align: center;">
            <a href="${loginUrl}" class="button">Start Exploring</a>
          </div>
          
          <div class="footer">
            <p>&copy; ${new Date().getFullYear()} f0ck.org</p>
          </div>
        </div>
      </body>
      </html>
    `,
    text: `
      Welcome to f0ck.org!
      
      Hey ${username},
      
      Your account is ready. Here's what you can do:
      - Upload images, GIFs, and videos with tags
      - Create and organize content with pools
      - Comment and interact with the community
      - Upgrade to Premium for custom styles
      
      Start exploring: ${loginUrl}
      
      © ${new Date().getFullYear()} f0ck.org
    `,
  };
};
