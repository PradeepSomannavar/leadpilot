import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_TIME_ZONE } from "@/lib/time/time-zones";
import type { Queryable } from "../queue/queue";
import { CHECKPOINT_INSTRUCTION, closingInstruction } from "./opening/checkpoint";
import { DECLARATION_INSTRUCTION, declarationInstruction } from "./declaration";
import {
  INTERNAL_CONSULTATION_INSTRUCTION,
  NEUTRAL_PERSONA,
  internalConsultationInstruction,
  buildSystemPrompt,
  neutralPersona,
} from "./case-conversation/context";
import { organizationFacts } from "./organization-facts";
import {
  ITEM_1_PT_PHRASES,
  localizedBlocks,
  languageDirective,
  localizedTools,
  engineLanguage,
} from "./turn-language";
import {
  AGENT_TOOL_DEFS,
  AUTHORSHIP_SYSTEM_BLOCK,
  CASES_SYSTEM_BLOCK,
  TRANSPARENCY_SYSTEM_BLOCK,
  previewModeBlock,
  residentCalendarBlocks,
} from "./inbound-turn";
import { OPERATOR_SYSTEM_PROMPT, operatorSystemPrompt } from "./operator-turn";

const ALL_TOOLS_OF_CALENDAR = [
  "crm_find_free_slots",
  "crm_list_event_types",
  "crm_book_appointment",
  "crm_reschedule_appointment",
];

const BLOCKS_RESIDENT_PT = [
  "Organization memory.",
  TRANSPARENCY_SYSTEM_BLOCK,
  AUTHORSHIP_SYSTEM_BLOCK,
  CASES_SYSTEM_BLOCK,
  ...residentCalendarBlocks(ALL_TOOLS_OF_CALENDAR),
  previewModeBlock("sandbox"),
  languageDirective("en"),
];


function proseOfSystemOfTurn(idioma: "en"): string {
  const resident = localizedBlocks(BLOCKS_RESIDENT_PT, idioma);
  const descriptions = Object.values(localizedTools(AGENT_TOOL_DEFS, idioma)).map(
    (t) => t.description,
  );
  return [
    ...resident,
    ...descriptions,
    buildSystemPrompt({ persona: "Persona do agente.", memoriaDaOrganizacao: null, idioma }),
    closingInstruction(idioma),
    operatorSystemPrompt(idioma),
    neutralPersona(idioma),
    internalConsultationInstruction(idioma),
    declarationInstruction(idioma),
  ].join("\n\n");
}

describe("turn system text uses the organization language", () => {





  it("the turn builds blocks in the original order and adds the directive last", () => {
    const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const start = source.indexOf("const blocosResidentes = [");
    expect(start).toBeGreaterThan(-1);


    const excerpt = source.slice(start, source.indexOf("const openingContext", start));
    const milestones = [
      "TRANSPARENCY_SYSTEM_BLOCK, AUTHORSHIP_SYSTEM_BLOCK",
      "push(CASES_SYSTEM_BLOCK)",
      "push(...residentCalendarBlocks(",
      "push(previewModeBlock(preview.kind))",
      "push(languageDirective(idiomaDaOrg))",
    ];
    const positions = milestones.map((milestone) => excerpt.indexOf(milestone));
    expect(positions.filter((p) => p < 0)).toEqual([]);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));

    expect(source).toContain("localizedBlocks(blocosResidentes, idiomaDaOrg)");
  });

});

describe("tool description carrying a rule", () => {
  it("keeps the progress rule, original schema, and unchanged note description", () => {
    const tools = localizedTools(AGENT_TOOL_DEFS, "en");
    expect(tools.update_lead_state!.description).toContain("Never make up progress without evidence in the conversation.");
    expect(tools.update_lead_state!.inputSchema).toBe(AGENT_TOOL_DEFS.update_lead_state!.inputSchema);
    expect(tools.save_lead_note!.description).toBe(AGENT_TOOL_DEFS.save_lead_note!.description);
  });
});

describe("language reaches the turn without a new query", () => {
  it("one query reads the time zone and legacy locale, which falls back to English", async () => {
    const queries: string[] = [];
    const db: Queryable = {
      query: (async (sql: string) => {
        queries.push(sql);
        return { rows: [{ timezone: "America/Sao_Paulo", locale: "es" }], rowCount: 1 };
      }) as unknown as Queryable["query"],
    };
    await expect(organizationFacts(db, "org-1")).resolves.toEqual({
      fuso: "America/Sao_Paulo",
      idioma: "en",
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("select timezone, locale from organizations");
  });

  it("null or unknown locale and failed reads fall back to English", async () => {
    const nullValue: Queryable = {
      query: (async () => ({ rows: [{ timezone: "America/Sao_Paulo", locale: null }], rowCount: 1 })) as unknown as Queryable["query"],
    };
    await expect(organizationFacts(nullValue, "org-1")).resolves.toEqual({
      fuso: "America/Sao_Paulo",
      idioma: "en",
    });

    const exceeded: Queryable = {
      query: (async () => {
        throw new Error("banco fora");
      }) as unknown as Queryable["query"],
    };
    await expect(organizationFacts(exceeded, "org-1")).resolves.toEqual({
      fuso: DEFAULT_TIME_ZONE,
      idioma: "en",
    });
  });

  it("normalizarIdioma restricts the organization field to the product default", () => {
    expect(engineLanguage("en")).toBe("en");
    expect(engineLanguage("pt-BR")).toBe("en");
    expect(engineLanguage(null)).toBe("en");
    expect(engineLanguage("klingon")).toBe("en");
  });
});

describe("language decisions do not spread through the engine", () => {
  const root = join(process.cwd(), "lib/agent-engine");

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return files(path);
      return path.endsWith(".ts") ? [path] : [];
    });
  }

  it("no file compares locale with a language literal outside the language module", () => {
    const suspicious = files(root)
      .filter((pathLocal) => !pathLocal.endsWith("turn-language.ts"))
      .filter((pathLocal2) => !pathLocal2.endsWith("turn-language.test.ts"))
      .filter((pathLocal3) => /locale\s*===\s*["']es["']|idioma\s*===\s*["']es["']/.test(readFileSync(pathLocal3, "utf8")));
    expect(suspicious).toEqual([]);
  });
});
