import { defineConfig } from "@playwright/test";

const PORT = process.env.E2E_PORT ?? "3002";

export default defineConfig({
  testDir: ".",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Microfone falso: o composer grava áudio via getUserMedia/MediaRecorder —
    // sem isto o passo 5 da jornada não existe em headless.
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        "--autoplay-policy=no-user-gesture-required",
      ],
    },
    permissions: ["microphone"],
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      dependencies: ["setup"],
      testIgnore: /auth\.setup\.ts/,
      use: { browserName: "chromium", storageState: ".auth/journeys-admin.json" },
    },
  ],
});
