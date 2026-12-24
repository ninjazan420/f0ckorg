/**
 * Shared modern f0ck.org e-mail layout.
 *
 * Inline styles are used on every table/cell because Gmail, Outlook and
 * Apple Mail disagree on <style> support. The palette matches the site:
 * near-black canvas, zinc card, violet/pink accent and crisp off-white text.
 * Every interpolated value is escaped; callers may pass pre-escaped HTML only
 * through `bodyHtml`.
 */

export function escapeEmailHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface EmailLayoutCta {
  label: string;
  url: string;
}

export interface EmailLayoutDetail {
  label: string;
  value: string;
}

export interface EmailLayoutInput {
  title: string;
  preheader?: string;
  eyebrow?: string;
  intro?: string;
  /** Trusted, already-escaped HTML block(s). */
  bodyHtml?: string;
  highlight?: { label: string; value: string; note?: string };
  details?: EmailLayoutDetail[];
  cta?: EmailLayoutCta;
  secondaryCta?: EmailLayoutCta;
  /** Show the raw CTA URL as a fallback link box. */
  showCtaUrl?: boolean;
  footnote?: string;
  footerNote?: string;
}

function escapeAttr(value: unknown): string {
  return escapeEmailHtml(value);
}

function renderButton(
  cta: EmailLayoutCta,
  secondary = false,
): string {
  const styles = secondary
    ? "display:inline-block;padding:12px 22px;border-radius:12px;border:1px solid #3f3f46;color:#e4e4e7;text-decoration:none;font-weight:600;font-size:13px;background-color:#18181b;"
    : "display:inline-block;padding:14px 28px;border-radius:12px;background-color:#7c3aed;background-image:linear-gradient(135deg,#7c3aed 0%,#db2777 100%);color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;letter-spacing:0.01em;";
  return `<a href="${escapeAttr(cta.url)}" style="${styles}">${escapeEmailHtml(cta.label)}</a>`;
}

export function renderEmailLayout(input: EmailLayoutInput): string {
  const preheader = input.preheader
    ? `<div style="display:none;font-size:1px;color:#050507;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeEmailHtml(input.preheader)}</div>`
    : "";

  const intro = input.intro
    ? `<p style="margin:0 0 16px 0;font-size:15px;line-height:1.65;color:#d4d4d8;">${escapeEmailHtml(input.intro)}</p>`
    : "";

  const body = input.bodyHtml
    ? `<div style="font-size:15px;line-height:1.65;color:#d4d4d8;">${input.bodyHtml}</div>`
    : "";

  const highlight = input.highlight
    ? `<div style="margin:20px 0;padding:18px 20px;border-radius:16px;background-color:#18181b;border:1px solid #27272a;">
        <div style="font-size:10px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#a78bfa;margin-bottom:6px;">${escapeEmailHtml(input.highlight.label)}</div>
        <div style="font-size:24px;line-height:1.25;font-weight:800;color:#fafafa;letter-spacing:-0.01em;">${escapeEmailHtml(input.highlight.value)}</div>
        ${input.highlight.note ? `<div style="margin-top:8px;font-size:12px;line-height:1.55;color:#a1a1aa;">${escapeEmailHtml(input.highlight.note)}</div>` : ""}
      </div>`
    : "";

  const details =
    input.details && input.details.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0;border-collapse:collapse;">${input.details
          .map(
            (row, index) =>
              `<tr>
                <td style="padding:10px 0;border-top:${index === 0 ? "0" : "1px solid #27272a"};font-size:12px;color:#a1a1aa;width:38%;vertical-align:top;">${escapeEmailHtml(row.label)}</td>
                <td style="padding:10px 0;border-top:${index === 0 ? "0" : "1px solid #27272a"};font-size:13px;color:#e4e4e7;font-weight:600;text-align:right;vertical-align:top;word-break:break-word;">${escapeEmailHtml(row.value)}</td>
              </tr>`,
          )
          .join("")}</table>`
      : "";

  const cta = input.cta
    ? `<div style="margin:24px 0 10px 0;text-align:center;">${renderButton(input.cta)}</div>`
    : "";

  const secondaryCta = input.secondaryCta
    ? `<div style="margin:10px 0 4px 0;text-align:center;">${renderButton(input.secondaryCta, true)}</div>`
    : "";

  const ctaUrl =
    input.showCtaUrl && input.cta
      ? `<div style="margin:14px 0 0 0;padding:12px 14px;border-radius:12px;background-color:#0a0a0c;border:1px solid #27272a;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px;line-height:1.5;color:#a78bfa;word-break:break-all;">${escapeEmailHtml(input.cta.url)}</div>`
      : "";

  const footnote = input.footnote
    ? `<p style="margin:18px 0 0 0;font-size:12px;line-height:1.6;color:#a1a1aa;">${escapeEmailHtml(input.footnote)}</p>`
    : "";

  const year = new Date().getFullYear();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark light">
  <meta name="supported-color-schemes" content="dark light">
  <title>${escapeEmailHtml(input.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#050507;color:#e4e4e7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  ${preheader}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#050507;padding:28px 14px;border-collapse:collapse;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#111114;border:1px solid #27272a;border-radius:24px;overflow:hidden;border-collapse:separate;">
          <tr>
            <td style="height:4px;background-color:#7c3aed;background-image:linear-gradient(90deg,#7c3aed 0%,#db2777 55%,#f59e0b 100%);font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:26px 28px 0 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                <tr>
                  <td style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#fafafa;">f0ck<span style="color:#a78bfa;">.org</span></td>
                  <td align="right" style="font-size:10px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#71717a;">Anonymous imageboard</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 28px 28px 28px;">
              ${input.eyebrow ? `<div style="font-size:10px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:#a78bfa;margin-bottom:8px;">${escapeEmailHtml(input.eyebrow)}</div>` : ""}
              <h1 style="margin:0 0 16px 0;font-size:26px;line-height:1.2;font-weight:800;letter-spacing:-0.025em;color:#fafafa;">${escapeEmailHtml(input.title)}</h1>
              ${intro}
              ${body}
              ${highlight}
              ${details}
              ${cta}
              ${secondaryCta}
              ${ctaUrl}
              ${footnote}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 22px 28px;border-top:1px solid #27272a;background-color:#0c0c0f;">
              <p style="margin:0;font-size:11px;line-height:1.65;color:#71717a;">${escapeEmailHtml(input.footerNote || `This automated message was sent by f0ck.org. © ${year} f0ck.org · 18+ only.`)}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
