declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: "development" | "production" | "test";
    NEXTAUTH_URL: string;
    NEXTAUTH_SECRET: string;
    AUTH_DISCORD_ID: string;
    AUTH_DISCORD_SECRET: string;
    MONGODB_URI: string;
    [key: string]: string | undefined;
  }
}
