import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");

describe("The usual E2E preparation includes the local extensions catalog", () => {
  it.each(["", "56330"])("includes the catalog and respects E2E_PORT=%s", (port) => {


    const destination = mkdtempSync(path.join(tmpdir(), "deskcomm-env-extensoes-"));
    try {
      mkdirSync(path.join(destination, "scripts"));
      mkdirSync(path.join(destination, "bin"));
      const script = path.join(destination, "scripts/generate-e2e-env.sh");
      copyFileSync(path.join(root, "scripts/generate-e2e-env.sh"), script);
      writeFileSync(
        path.join(destination, "bin/supabase"),
        `#!/usr/bin/env bash
set -eu
if [ "$*" = 'status' ]; then exit 0; fi
if [ "$*" = 'status -o env' ]; then
  printf '%s\\n' 'API_URL="http://127.0.0.1:54321"' 'ANON_KEY="synthetic-anon"' 'SERVICE_ROLE_KEY="synthetic-service"' 'DB_URL="postgresql://postgres:senha-sintetica@127.0.0.1:54322/postgres"'
  exit 0
fi
exit 2
`,
        { mode: 0o700 },
      );
      const key = Buffer.alloc(32, 1).toString("base64");
      writeFileSync(
        path.join(destination, ".env.e2e"),
        ["CPF_ENCRYPTION_KEY", "WAHA_BYO_ENCRYPTION_KEY", "AI_CRED_AES_KEY"]
          .map((name) => `${name}=${key}\n`)
          .join(""),
        { mode: 0o600 },
      );
      execFileSync("bash", [script], {
        cwd: destination,
        env: { ...process.env, PATH: `${destination}/bin:${process.env.PATH}`, E2E_PORT: port },
        stdio: "pipe",
        timeout: 10_000,
      });
      const environment = readFileSync(path.join(destination, ".env.e2e"), "utf8");
      expect(environment).toContain(`NEXT_PUBLIC_APP_URL=http://localhost:${port || "3001"}\n`);
      expect(environment).toContain("NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n");
      expect(environment).toContain("EXTENSIONS_LOCAL_CATALOG_ORIGIN=http://127.0.0.1:56331\n");


      expect(environment).toContain("JEV_API_BASE_URL=http://127.0.0.1:3996\n");

      expect(environment).toContain("COBRANCA_API_BASE_URL_TESTE=http://127.0.0.1:3995\n");
      expect(environment).toContain(`CPF_ENCRYPTION_KEY=${key}\n`);
      expect(environment).toContain("SENTRY_DSN=off\n");
    } finally {
      rmSync(destination, { recursive: true, force: true });
    }
  });
});
