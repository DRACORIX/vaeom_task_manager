import { defineProject } from "vitest/config";
export default defineProject({ test: { name: "updater", environment: "node", include: ["test/**/*.test.ts"] } });
