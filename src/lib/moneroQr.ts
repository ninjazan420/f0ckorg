import QRCode from "qrcode";

/**
 * Renders a Monero payment URI as a base64 SVG data URI.
 *
 * Server-side only (the `qrcode` package is a Node library) so the client never
 * has to pull in a QR implementation - it just drops the string into an
 * `<img src>`.
 *
 * The SVG is rendered with an explicit white background and black modules: that
 * contrast is what makes the code scannable in both light and dark UI themes.
 */
export async function renderMoneroQrDataUri(
  uri: string,
  options: { size?: number } = {},
): Promise<string> {
  const size = options.size ?? 320;
  const svg = await QRCode.toString(uri, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 1,
    width: size,
    color: {
      dark: "#000000",
      light: "#ffffff",
    },
  });
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf-8").toString("base64")}`;
}
