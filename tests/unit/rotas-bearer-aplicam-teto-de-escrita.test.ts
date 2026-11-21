import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const BASE = path.join(RAIZ, "app/api/v1");

const TETO_POR_OUTRO_CAMINHO: Record<string, string> = {
  // #1491: o teto de `/messages` nasceu antes do helper e chama `checkRateLimit`
  // direto, com os mesmos números (por token e por organização).
  "app/api/v1/messages/route.ts": "checkRateLimit",
};

const CHAMADA_COM_RETURN =
  /const (\w+) = await tetoDeEscritaDoToken\(\w+, "[^"]+", [^;]+\);\s*if \(\1\) return \1;/;

const rotasBearer = (readdirSync(BASE, { recursive: true }) as string[])
  .filter((rel) => path.basename(rel) === "route.ts")
  .map((rel) => path.posix.join("app/api/v1", rel.split(path.sep).join("/")))
  .filter((rel) => readFileSync(path.join(RAIZ, rel), "utf8").includes("resolveAuthDual("))
  .sort();

describe("rotas com resolveAuthDual aplicam teto de escrita", () => {
  it("a varredura acha as rotas (controle de vacuidade)", () => {
    // Piso, não igualdade: 8 é quantas existiam quando o teste nasceu. Rota
    // nova não deve exigir editar este número.
    expect(rotasBearer.length).toBeGreaterThanOrEqual(8);
  });

  it.each(rotasBearer.filter((rel) => !(rel in TETO_POR_OUTRO_CAMINHO)))(
    "%s chama tetoDeEscritaDoToken e devolve a resposta dele",
    (rel) => {
      const fonte = readFileSync(path.join(RAIZ, rel), "utf8");
      expect(fonte, `${rel}: falta \`const x = await tetoDeEscritaDoToken(...); if (x) return x;\``).toMatch(
        CHAMADA_COM_RETURN,
      );
    },
  );

  it.each(Object.entries(TETO_POR_OUTRO_CAMINHO))(
    "%s está na allowlist e ainda usa %s",
    (rel, marca) => {
      expect(rotasBearer, `${rel} saiu da varredura: tire-o da allowlist`).toContain(rel);
      expect(readFileSync(path.join(RAIZ, rel), "utf8")).toContain(`await ${marca}(`);
    },
  );
});
