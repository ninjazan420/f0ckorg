export const DISCORD_CALLBACK_URL = `${process.env.NEXTAUTH_URL}/api/connect/discord/callback`;

export const GITHUB_CALLBACK_URL = `${process.env.NEXTAUTH_URL}/api/connect/github/callback`;

export const NEXTAUTH_URL = process.env.NEXTAUTH_URL || "http://localhost:3000";
