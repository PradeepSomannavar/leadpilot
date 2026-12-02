import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const BASELINE = path.join(ROOT, "supabase/baseline.sql");

const PLAYBOOK_SPEECH_OF: Record<string, string[]> = {
  agendamento: [
    "crm_list_event_types",
    "crm_find_free_slots",
    "crm_book_appointment",
    "crm_reschedule_appointment",
    "crm_cancel_appointment",
  ],
};


function playbooksSemeados(): Map<string, string> {
  const sql = readFileSync(BASELINE, "utf8");
  const achados = new Map<string, string>();
  const re = /values\s*\(\s*null,\s*'([a-z_]+)',[\s\S]*?\$body\$([\s\S]*?)\$body\$/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) achados.set(m[1]!, m[2]!);
  return achados;
}

const DEBT_FROZEN: Record<string, string> = {};

describe("seeded playbook cites the tool that talks about the same action", () => {
  const corpos = playbooksSemeados();

  it("CONTROL: Scan finds baseline playbooks", () => {


    expect(corpos.size).toBeGreaterThan(0);
    expect([...corpos.keys()]).toContain("agendamento");
  });

  it("CONTROL: bodies have content, they are not empty shells", () => {
    for (const [name, body] of corpos) {
      expect(body.length, `corpo de ${name} veio vazio`).toBeGreaterThan(200);
    }
  });

  it("every frozen debt explains why, and its playbook exists", () => {


    for (const [playbook, reason] of Object.entries(DEBT_FROZEN)) {
      expect(reason.length, `${playbook} está congelado sem motivo escrito`).toBeGreaterThan(40);
      expect(corpos.has(playbook), `${playbook} está congelado e não existe no baseline`).toBe(true);
      expect(
        PLAYBOOK_SPEECH_OF[playbook] !== undefined,
        `${playbook} está congelado e não está em PLAYBOOK_FALA_DE — nada aqui pode expirá-lo`,
      ).toBe(true);
    }
  });

  it("frozen debt that has ALREADY BEEN PAID cannot continue here", () => {
    const obsoletas: string[] = [];
    const notKnowEvaluate: string[] = [];
    for (const playbook of Object.keys(DEBT_FROZEN)) {
      const body = corpos.get(playbook);
      const tools = PLAYBOOK_SPEECH_OF[playbook];
      if (body === undefined || tools === undefined) {
        notKnowEvaluate.push(playbook);
        continue;
      }
      if (tools.every((f) => body.includes(f))) obsoletas.push(playbook);
    }
    expect(
      notKnowEvaluate,
      "Entrada congelada que este caso não sabe avaliar (playbook ausente do baseline ou não " +
        "declarado em PLAYBOOK_FALA_DE). Ela não expira por nenhum caminho: a guarda que a " +
        "expulsaria é justamente esta. Corrija a lista — não ignore.",
    ).toEqual([]);
    expect(
      obsoletas,
      "A dívida foi PAGA — o playbook já cita todas as ferramentas declaradas — e a entrada " +
        "continua na lista. A partir de agora ela não adia nada: ela DESLIGA a vigilância " +
        "sobre esse playbook. Remova a entrada.",
    ).toEqual([]);
  });

  it("every declared playbook cites the tools that talk about the same action", () => {
    const missing: string[] = [];
    for (const [playbook, tools] of Object.entries(PLAYBOOK_SPEECH_OF)) {
      if (DEBT_FROZEN[playbook]) continue;
      const body = corpos.get(playbook);
      if (body === undefined) {
        missing.push(`${playbook} → o playbook não existe no baseline`);
        continue;
      }
      for (const f of tools) {
        if (!body.includes(f)) missing.push(`${playbook} → não cita ${f}`);
      }
    }

    expect(
      missing,
      "Playbook semeado fala de uma ação para a qual existe ferramenta, e não a nomeia. " +
        "Os dois textos chegam ao modelo na MESMA janela (tools + system em " +
        "`serializeStablePrefix`), e o playbook que não conhece a ferramenta manda o modelo " +
        "fazer à mão o que ele tem capacidade de fazer — ou, pior, manda o CONTRÁRIO. " +
        "⚠️ Citar não é concordar: este gate pega a OMISSÃO, não a contradição.",
    ).toEqual([]);
  });
});

describe("the agenda playbook teaches TWO steps in the chain (#1019)", () => {
  const body = playbooksSemeados().get("agendamento") ?? "";

  it("CONTROL: the playbook exists in the baseline", () => {
    expect(body.length).toBeGreaterThan(200);
  });

  it("names the first step and the `slug` that connects each other", () => {
    expect(body).toContain("crm_list_event_types");
    expect(body).toContain("event_type_slug");
    expect(body).toContain("no MESMO TURNO");

    expect(body).toContain("Se `crm_list_event_types` também estiver na sua mão");

    expect(body).toContain("e `crm_list_event_types` está na sua mão");
  });

  it("call for timetable consultation BEFORE responding, not after the list", () => {
    expect(body).toContain("chame\n  `crm_find_free_slots` com o `event_type_slug` dele ANTES de responder");
  });

  it("the chain continues until the mark, with the `starts_at` that the query returned", () => {
    expect(body).toContain("crm_book_appointment");
    expect(body).toContain("`starts_at` que `crm_find_free_slots` devolveu");

    expect(body).toContain("e `crm_book_appointment` está na sua mão");
  });

  it("the outcome of the handoff remains CONDITIONED on not having the tool", () => {
    expect(body).toContain("- SE você não tem a ferramenta → não invente");
    expect(body).toContain("- Você não tem essa ferramenta → aí sim:");
  });
});
