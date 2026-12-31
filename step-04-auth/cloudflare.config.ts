import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-31",
		entrypoint,
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		env: {
			NOTES: bindings.kv({ id: "aa2a4841e5464ef28447b0573adeb51e" }),
			AUTH_DB: bindings.d1({
				name: "learn-mcp-step-04-auth",
				id: "fe9f20d2-7dfa-4bef-9991-9dede7acf347",
			}),
		},
	},
});
