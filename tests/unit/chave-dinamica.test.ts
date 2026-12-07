import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { scanI18nKeys } from "./helpers/chave-dinamica";
import { REPO_ROOT } from "./helpers/varrer-codigo";

describe("i18n key scanner call names", () => {
  it.each(["t", "traduzir", "translate", "translateText"])(
    "%s detects literal, resolved dynamic and unresolved keys",
    (call) => {
      const directory = mkdtempSync(join(REPO_ROOT, "tests", "unit", "__key-scanner-"));
      try {
        writeFileSync(
          join(directory, "source.ts"),
          [
            'const dynamicKey = "Resolved dynamic key";',
            `${call}("Literal key");`,
            `${call}(dynamicKey);`,
            `${call}(runtimeKey);`,
          ].join("\n"),
        );

        const result = scanI18nKeys([relative(REPO_ROOT, directory)]);

        expect(result.arquivosVarridos).toBe(1);
        expect([...result.chaves.keys()].sort()).toEqual(["Literal key", "Resolved dynamic key"]);
        expect(result.dinamicos).toEqual([
          expect.objectContaining({
            chamada: call,
            expressao: "dynamicKey",
            valores: ["Resolved dynamic key"],
          }),
        ]);
        expect(result.naoResolvidos).toEqual([
          expect.objectContaining({ expressao: "runtimeKey" }),
        ]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});
