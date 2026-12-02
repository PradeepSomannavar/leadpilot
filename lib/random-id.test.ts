import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { randomId } from "./random-id";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("randomId — UUID v4 inside AND outside secure contexts", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("Available crypto.randomUUID delegates", () => {
    expect(randomId()).toMatch(UUID_V4);
  });

  it("WITHOUT crypto.randomUUID in insecure contexts, getRandomValues produces valid v4", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    for (let i = 0; i < 50; i++) expect(randomId()).toMatch(UUID_V4);
  });

  const ONLY_SERVER: Record<string, string> = {
    "lib/random-id.ts": "é o próprio helper: só delega quando randomUUID existe",
    "lib/agent-engine/edge/crm/send-ledger.ts":
      "importa node:crypto; roda no worker do agente e nas rotas de envio",
    "lib/agent-engine/flywheel/live.ts": "importa pg; só o workers/agent-worker usa",
    "lib/branding/logo.ts":
      "o módulo vai ao bundle (CampoDeLogo importa TAMANHO_MAXIMO_DO_LOGO), mas caminhoNovoDoLogo só é chamado em app/api/v1/marca/logo",
    "lib/channels/nome-da-sessao.ts":
      "nomeDaSessaoNovo só é chamado em lib/channels/connect-*, que cria a sessão pelo servidor",
    "lib/followup/nome-da-copia.ts":
      "nomeDaCopia só é chamado em app/api/v1/ai/followup-flows/[id]/duplicate e em lib/ai/agents/duplicate (rota de duplicar e server action)",
    "lib/schemas/_validate.ts": "validação de body das rotas de app/api",
  };

  it("No browser-reaching file uses raw crypto.randomUUID", () => {
    const root = join(__dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          walk(p);
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) {
          const rel = relative(root, p).split(sep).join("/");
          if (rel.startsWith("app/api/") || rel in ONLY_SERVER) continue;
          if (/crypto\.randomUUID\(/.test(readFileSync(p, "utf8"))) offenders.push(rel);
        }
      }
    };
    for (const d of ["app", "components", "hooks", "lib"]) walk(join(root, d));
    expect(offenders, "use randomId() de lib/random-id.ts").toEqual([]);
  });

  it("Server-only allowlist has no files that stopped calling randomUUID", () => {
    const root = join(__dirname, "..");
    const deadItems = Object.keys(ONLY_SERVER).filter(
      (rel) => !/crypto\.randomUUID\(/.test(readFileSync(join(root, rel), "utf8")),
    );
    expect(deadItems).toEqual([]);
  });
});
