import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const SCRIPT = read("hostgator-setup-kit/CLAUDE.md");
const GUIDE = read(".agents/skills/deskcomm-instalar/SKILL.md");
const REFERENCES = [
  "o-que-a-instalacao-pede",
  "problemas-e-armadilhas",
  "scripts-do-kit",
  "dominio-e-dns",
  "supabase",
  "agencia",
].map((n) => read(`.agents/skills/deskcomm-instalar/references/${n}.md`));
const GUIDE_WHOLE = [GUIDE, ...REFERENCES].join("\n");
const INSTALL = read("hostgator-setup-kit/install.sh");


const PHRASES_THAT_SALVAM = [
  "Session pooler",
  /registro A|\bA record\b/i,
  "SUPABASE_ACCESS_TOKEN",
  "OpenRouter",
  "SENTRY_DSN=off",
  "*_PULL_POLICY",
];


const PHRASES_OVERDUE = [
  "no primeiro login o CRM pede",
  "pede a verificação em duas etapas",
  "por padrão os erros desta instalação são enviados",
];

describe("kit script × installation guide", () => {
  it("the script points to the built-in guide", () => {
    expect(SCRIPT).toContain(".agents/skills/deskcomm-instalar/SKILL.md");
  });

  it.each(PHRASES_THAT_SALVAM)("the phrase %j is in the script AND in the guide", (phrase) => {
    for (const [name, text] of [["roteiro", SCRIPT], ["guia", GUIDE_WHOLE]] as const) {
      if (typeof phrase === "string") {
        expect(text, `${name} sem: ${phrase}`).toContain(phrase);
      } else {
        expect(text.replaceAll("**", ""), `${name} sem: ${phrase}`).toMatch(phrase);
      }
    }
  });

  it("they both say two-step verification is optional", () => {
    const optional = /duas etapas é opcional|two-factor verification is optional/i;
    expect(SCRIPT).toMatch(optional);
    expect(GUIDE).toMatch(optional);
  });

  it.each(PHRASES_OVERDUE)("the expired statement %j has not survived anywhere", (phrase) => {
    for (const [name, text] of [
      ["hostgator-setup-kit/CLAUDE.md", SCRIPT],
      ["deskcomm-instalar", GUIDE_WHOLE],
      ["hostgator-setup-kit/install.sh", INSTALL],
    ] as const) {
      const rowsThatAfirmam = text
        .split("\n")

        .filter((l) => l.includes(phrase) && !/dizia|era a regra|mediu|afirmava/.test(l));
      expect(rowsThatAfirmam, `${name} ainda afirma: ${phrase}`).toEqual([]);
    }
  });

  it("install.sh's final banner reflects the choice of telemetry rather than asserting a default", () => {
    expect(INSTALL).toContain("telemetria_no_banner()");
    expect(INSTALL).toMatch(/if \[ "\$\{SENTRY_DSN:-\}" = "off" \]/);
  });
});
