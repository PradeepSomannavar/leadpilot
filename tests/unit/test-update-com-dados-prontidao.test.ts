import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, "scripts/test-update-com-dados.sh"), "utf8");

function blockOfProntidao(script = SCRIPT): string {
  const start = script.indexOf("# `pg_isready` e `psql` sem `-h` mentem aqui");
  const end = script.indexOf("psql_stop()", start);

  if (start < 0 || end < 0) {
    throw new Error("não achei o bloco de prontidão de test-update-com-dados.sh");
  }

  return script.slice(start, end);
}

function probeUsesTcp(block: string): boolean {
  return /docker exec \"\$CONTAINER\" psql -h 127\.0\.0\.1\b/.test(block);
}

describe("test:db:update expects the final Postgres, not the temporary initdb server", () => {
  it("forces the readiness probe to use TCP", () => {
    const block = blockOfProntidao();

    expect(probeUsesTcp(block)).toBe(true);
    expect(block).toContain("temporário não escuta TCP");
  });

  it("turns red if the probe returns to the local socket", () => {
    const block = blockOfProntidao();
    const sabotado = block.replace("psql -h 127.0.0.1", "psql");

    expect(probeUsesTcp(sabotado)).toBe(false);
  });
});
