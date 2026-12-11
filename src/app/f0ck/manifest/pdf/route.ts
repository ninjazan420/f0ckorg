export async function GET() {
  const manifestHtml = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>f0ck.org Manifesto</title>
    <style>
        body {
            font-family: 'Courier New', monospace;
            max-width: 720px;
            margin: 40px auto;
            padding: 0 20px;
            line-height: 1.7;
            color: #1a1a1a;
        }
        h1 { font-size: 1.8rem; margin-bottom: 0.25rem; }
        h2 { font-size: 1.3rem; margin-top: 2rem; margin-bottom: 0.75rem; }
        p { margin-bottom: 1rem; }
        .footer {
            margin-top: 3rem;
            padding-top: 1rem;
            border-top: 1px solid #ccc;
            font-size: 0.85rem;
            color: #666;
        }
        @media print {
            body { margin: 0; padding: 0; }
        }
    </style>
</head>
<body>
    <h1>f0ck.org Manifesto</h1>
    <p style="color: #666; font-size: 0.9rem;">The principles that guide our community and our code.</p>

    <h2>Anonymity as a Safe Space</h2>
    <p>Anonymity is not a shield for wrongdoing — it is a fundamental prerequisite for free thought. f0ck.org believes that true freedom of expression requires the ability to speak without fear of reprisal, doxxing, or social punishment. We provide a space where ideas stand on their own merit, disconnected from the identity, reputation, or status of the person sharing them. In an age of pervasive surveillance and algorithmic judgment, anonymous speech is an act of resistance. We protect it fiercely.</p>

    <h2>No Doxxing Policy</h2>
    <p>Revealing someone's real identity without their explicit consent is a violation of their safety and trust. f0ck.org has a zero-tolerance policy toward doxxing. Any attempt to uncover, share, or threaten to share personal information about another user will result in immediate and permanent exclusion from the platform. We do not debate this policy. Your identity is yours alone to disclose.</p>

    <h2>Old School Hacker Values</h2>
    <p>We embrace the hacker ethic: information wants to be free, hands-on exploration drives understanding, and decentralization prevents tyranny. Our code is open source. Our infrastructure is self-hosted. We reject walled gardens, proprietary lock-in, and the idea that users should be passive consumers. We build tools that empower, not extract. Every commit, every deploy, every feature is a step toward a more open and resilient web.</p>

    <h2>Anti-Surveillance Stance</h2>
    <p>We do not track you. We do not profile you. We do not sell your data. f0ck.org operates with no third-party analytics, no advertising trackers, and no hidden telemetry. Our servers log minimal technical data required for operation, and those logs are rotated regularly. We believe surveillance is a threat to liberty, whether practiced by corporations or governments. Our platform is designed from the ground up to minimize the collection of personal information.</p>

    <div class="footer">
        <p>This manifesto is a living document. It evolves with our community.<br>
        f0ck.org — Anonymous Imageboard</p>
    </div>
</body>
</html>`;

  return new Response(manifestHtml, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": 'attachment; filename="f0ck-manifest.html"',
    },
  });
}
