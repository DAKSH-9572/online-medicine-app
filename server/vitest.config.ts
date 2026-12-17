import { defineConfig } from "vitest/config";

const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://medapp:medapp@localhost:5432/medapp_test";

export default defineConfig({
  test: {
    fileParallelism: false,
    globalSetup: ["test/global-setup.ts"],
    env: { DATABASE_URL: TEST_URL },
  },
});
