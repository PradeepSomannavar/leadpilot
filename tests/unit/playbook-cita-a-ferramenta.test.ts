import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const BASELINE = path.join(RAIZ, "supabase/baseline.sql");

const PLAYBOOK_FALA_DE: Record<string, string[]> = {
  agendamento: [
    "crm_list_event_types",
    "crm_find_free_slots",
    "crm_book_appointment",
    "crm_reschedule_appointment",
    "crm_cancel_appointment",
  ],
};

/** Extrai os corpos `$body$…$body$` do baseline, com o nome do playbook. */
function playbooksSemeados(): Map<string, string> {
  const sql = readFileSync(BASELINE, "utf8");
  const achados = new Map<string, string>();
  const re = /values\s*\(\s*null,\s*'([a-z_]+)',[\s\S]*?\$body\$([\s\S]*?)\$body\$/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) achados.set(m[1]!, m[2]!);
  return achados;
}

const DIVIDA_CONGELADA: Record<string, string> = {};

describe("playbook semeado cita a ferramenta que fala da mesma ação", () => {
  const corpos = playbooksSemeados();

  it("CONTROLE: a varredura acha os playbooks do baseline", () => {
    // Sem isto, uma mudança no formato do seed devolveria zero corpos e o teste abaixo
    // passaria varrendo o vazio — verde por instrumento morto.
    expect(corpos.size).toBeGreaterThan(0);
    expect([...corpos.keys()]).toContain("agendamento");
  });

  it("CONTROLE: os corpos têm conteúdo, não são casca vazia", () => {
    for (const [nome, corpo] of corpos) {
      expect(corpo.length, `corpo de ${nome} veio vazio`).toBeGreaterThan(200);
    }
  });

  it("toda dívida congelada explica o porquê, e o playbook dela existe", () => {
    // Allowlist sem razão vira depósito, e depósito não é exceção: é a regra desmontada.
    // E se o playbook sumir do baseline, a entrada aqui vira lixo que esconde o gate.
    for (const [playbook, motivo] of Object.entries(DIVIDA_CONGELADA)) {
      expect(motivo.length, `${playbook} está congelado sem motivo escrito`).toBeGreaterThan(40);
      expect(corpos.has(playbook), `${playbook} está congelado e não existe no baseline`).toBe(true);
      expect(
        PLAYBOOK_FALA_DE[playbook] !== undefined,
        `${playbook} está congelado e não está em PLAYBOOK_FALA_DE — nada aqui pode expirá-lo`,
      ).toBe(true);
    }
  });

  it("dívida congelada que JÁ FOI PAGA não pode continuar aqui", () => {
    const obsoletas: string[] = [];
    const naoSeiAvaliar: string[] = [];
    for (const playbook of Object.keys(DIVIDA_CONGELADA)) {
      const corpo = corpos.get(playbook);
      const ferramentas = PLAYBOOK_FALA_DE[playbook];
      if (corpo === undefined || ferramentas === undefined) {
        naoSeiAvaliar.push(playbook);
        continue;
      }
      if (ferramentas.every((f) => corpo.includes(f))) obsoletas.push(playbook);
    }
    expect(
      naoSeiAvaliar,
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

  it("todo playbook declarado cita as ferramentas que falam da mesma ação", () => {
    const faltando: string[] = [];
    for (const [playbook, ferramentas] of Object.entries(PLAYBOOK_FALA_DE)) {
      if (DIVIDA_CONGELADA[playbook]) continue; // nomeada acima, com dono e endereço.
      const corpo = corpos.get(playbook);
      if (corpo === undefined) {
        faltando.push(`${playbook} → o playbook não existe no baseline`);
        continue;
      }
      for (const f of ferramentas) {
        if (!corpo.includes(f)) faltando.push(`${playbook} → não cita ${f}`);
      }
    }

    expect(
      faltando,
      "Playbook semeado fala de uma ação para a qual existe ferramenta, e não a nomeia. " +
        "Os dois textos chegam ao modelo na MESMA janela (tools + system em " +
        "`serializeStablePrefix`), e o playbook que não conhece a ferramenta manda o modelo " +
        "fazer à mão o que ele tem capacidade de fazer — ou, pior, manda o CONTRÁRIO. " +
        "⚠️ Citar não é concordar: este gate pega a OMISSÃO, não a contradição.",
    ).toEqual([]);
  });
});

describe("o playbook da agenda ensina os DOIS passos da cadeia (#1019)", () => {
  const corpo = playbooksSemeados().get("agendamento") ?? "";

  it("CONTROLE: o playbook existe no baseline", () => {
    expect(corpo.length).toBeGreaterThan(200);
  });

  it("nomeia o primeiro passo e o `slug` que liga um ao outro", () => {
    expect(corpo).toContain("crm_list_event_types");
    expect(corpo).toContain("event_type_slug");
    expect(corpo).toContain("no MESMO TURNO");
    // o primeiro passo entra CONDICIONADO — ver a régua no docblock acima
    expect(corpo).toContain("Se `crm_list_event_types` também estiver na sua mão");
    // o passo 1 também: a condição é TER a ferramenta, não só faltar o `slug`
    expect(corpo).toContain("e `crm_list_event_types` está na sua mão");
  });

  it("manda chamar a consulta de horários ANTES de responder, não depois da lista", () => {
    expect(corpo).toContain("chame\n  `crm_find_free_slots` com o `event_type_slug` dele ANTES de responder");
  });

  it("a cadeia continua até a marcação, com o `starts_at` que a consulta devolveu", () => {
    expect(corpo).toContain("crm_book_appointment");
    expect(corpo).toContain("`starts_at` que `crm_find_free_slots` devolveu");
    // agente só de consulta não tem a marcação: a ordem de gravar vem condicionada
    expect(corpo).toContain("e `crm_book_appointment` está na sua mão");
  });

  it("o desfecho do handoff continua CONDICIONADO a não ter a ferramenta", () => {
    expect(corpo).toContain("- SE você não tem a ferramenta → não invente");
    expect(corpo).toContain("- Você não tem essa ferramenta → aí sim:");
  });
});
