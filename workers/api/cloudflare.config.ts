import { bindings, defineConfig } from "@cloudflare/config/public";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "radar-conciertos-api",
    entrypoint,
    compatibilityDate: "2026-12-30",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.1,
      },
    },
    env: {
      // Non-secret runtime vars
      GEMINI_MODEL: bindings.text("gemini-3.5-flash-lite"),
      ALLOWED_ORIGINS: bindings.text("*"),

      // Encrypted secrets (NEVER commit values; upload via CLI / --secrets-file)
      GEMINI_API_KEY: bindings.secret(),
      APP_CLIENT_TOKEN: bindings.secret(),

      // Phase 2 (Cloud backup + social radar sharing between friends):
      // Uncomment when ready to provision Cloudflare D1 and KV:
      // DB: bindings.d1({ name: "radar-conciertos-db" }),
      // CACHE_KV: bindings.kv({ name: "radar-conciertos-kv" }),
    },
  },
});
