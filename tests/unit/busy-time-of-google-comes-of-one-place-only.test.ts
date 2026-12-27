import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";


const VIEW = "calendar_selected_external_events";


const OWNER = "lib/calendar/external-busy-time.ts";


const CONSUMIDORES = ["app/app/agenda/page.tsx", "app/api/v1/agenda/agendamentos/route.ts"];

const root = process.cwd();

function filesDoRange(): string[] {
  const output = execFileSync(
    "git",
    ["ls-files", "--", "app/*.ts", "app/*.tsx", "lib/calendar/*.ts", "lib/calendar/*.tsx"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return output.split("\n").filter(Boolean);
}

describe("Google occupation has ONE reading, and it is lib/calendar/external-busy-time.ts", () => {
  it("no app/ or lib/calendar/ file other than the owner names the view", () => {
    const range = filesDoRange();


    expect(range.length, "git ls-files não devolveu arquivo nenhum do alcance").toBeGreaterThan(
      50,
    );
    expect(range, "o próprio dono precisa estar no alcance varrido").toContain(OWNER);

    const infratores = range.filter(
      (file) => file !== OWNER && readFileSync(join(root, file), "utf8").includes(VIEW),
    );
    expect(
      infratores,
      `só ${OWNER} pode ler "${VIEW}" — uma segunda consulta é a divergência da #525 de volta`,
    ).toEqual([]);
  });

  it("CONTROL: the owner actually names the view — otherwise the case above passes for emptiness", () => {
    expect(readFileSync(join(root, OWNER), "utf8")).toContain(VIEW);
  });

  it("the screen and route continue ASKING for a single reading", () => {
    for (const file of CONSUMIDORES) {
      expect(readFileSync(join(root, file), "utf8"), file).toContain("readExternalBusyTimes(");
    }
  });
});
