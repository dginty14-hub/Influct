import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          MIGRATIONS: await readD1Migrations("./migrations"),
          TWILIO_ACCOUNT_SID: "AC_fake", TWILIO_AUTH_TOKEN: "fake-token", GEMINI_API_KEY: "fake",
        },
      },
    })),
  ],
});
