import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { preferenciaPadraoDeLembrete } from "@/lib/tarefas/preferencia-de-lembrete";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import {
  avisoDaCentral,
  chaveDoAviso,
  janelaDaVarredura,
  lembretesDaRodada,
  ocasiaoDaTarefa,
  type TarefaLida,
} from "./route";

const NOW = new Date("2026-10-13T12:00:00.000Z");
const MIN = 60_000;

function pref(override: Partial<ReturnType<typeof preferenciaPadraoDeLembrete>> = {}) {
  return { ...preferenciaPadraoDeLembrete(), ...override };
}

function task(override: Partial<TarefaLida> = {}): TarefaLida {
  return {
    id: "t1",
    organization_id: "org-1",
    assigned_to: "pessoa-1",
    due_date: new Date(NOW.getTime() + 30 * MIN).toISOString(),
    status: "pending",
    title: "Ligar para o cliente",
    ...override,
  };
}

const NO_PREFERENCE = new Map();
const NOTHING_SEEN = new Set<string>();
/** Who is still on the team, in the `${organization_id}:${user_id}` pair the route builds. */
const TEAM = new Set(["org-1:pessoa-1"]);

describe("lembretesDaRodada — a janela de aviso", () => {
  it("tarefa que vence em 2h, com a janela padrão de 1h: a rodada não avisa", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() + 120 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("tarefa que vence em 30min: a rodada avisa, como task_due", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() + 30 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_due");
  });

  it("a janela que a PESSOA escolheu é a que vale", () => {
    const t = task({ due_date: new Date(NOW.getTime() + 30 * MIN).toISOString() });
    const preferences = new Map([["pessoa-1", pref({ antecedencia_min: 15 })]]);
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: [t], preferencias: preferences, jaAvisados: NOTHING_SEEN }, NOW)).toEqual([]);

    const withDay = new Map([["pessoa-1", pref({ antecedencia_min: 1440 })]]);
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: [t], preferencias: withDay, jaAvisados: NOTHING_SEEN }, NOW)[0]?.categoria).toBe(
      "task_due",
    );
  });
});

describe("lembretesDaRodada — a vencida sem conclusão", () => {
  it("tarefa vencida e pendente, com task_overdue ligado: dispara", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() })],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: true })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_overdue");
  });

  it("tarefa vencida MAS concluída não gera aviso nenhum", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString(), status: "done" })],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: true })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("o padrão do produto NÃO repete em vencida — quem não escolheu recebe só o aviso de antecedência", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });
});

describe("lembretesDaRodada — a preferência desligada não manda nada", () => {
  it("task_due desligado: a tarefa dentro da janela fica sem aviso", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() })],
        preferencias: new Map([["pessoa-1", pref({ task_due: false })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("task_overdue desligado: a tarefa vencida fica sem aviso", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() })],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: false })]]),
        jaAvisados: NOTHING_SEEN,
      },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("as duas desligadas: nenhuma tarefa da rodada vira aviso", () => {
    const preferences = new Map([["pessoa-1", pref({ task_due: false, task_overdue: false })]]);
    const tasks = [
      task({ id: "t1", due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() }),
      task({ id: "t2", due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() }),
    ];
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: tasks, preferencias: preferences, jaAvisados: NOTHING_SEEN }, NOW)).toEqual([]);
  });
});

describe("lembretesDaRodada — o que nunca vira aviso", () => {
  it("tarefa sem responsável não avisa: não há a quem mandar", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ assigned_to: null })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("a ocasião já avisada não repete — é a trava que o item da Central grava", () => {
    const t = task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() });
    const jaAvisados = new Set([chaveDoAviso(ocasiaoDaTarefa(t, "task_due"))]);
    expect(lembretesDaRodada({ membrosAtivos: TEAM, tarefas: [t], preferencias: NO_PREFERENCE, jaAvisados }, NOW)).toEqual([]);
  });

  it("a trava é POR CATEGORIA: task_due já avisado não impede o task_overdue", () => {
    // The same task has two moments, and the second doesn't vanish because the first
    // became a Central item — the person still needs to know the deadline passed.
    const t = task({ due_date: new Date(NOW.getTime() - 5 * MIN).toISOString() });
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM,
        tarefas: [t],
        preferencias: new Map([["pessoa-1", pref({ task_overdue: true })]]),
        jaAvisados: new Set([chaveDoAviso(ocasiaoDaTarefa(t, "task_due"))]),
      },
      NOW,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.categoria).toBe("task_overdue");
  });

  it("responsável sem preferência gravada cai no PADRÃO do produto, e não no silêncio", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: TEAM, tarefas: [task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() })], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toHaveLength(1);
  });
});

describe("a rota escreve na ORGANIZAÇÃO DA TAREFA, e com o par que a trava lê", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("o item da Central nasce com organization_id vindo da linha da tarefa", () => {
    expect(source).toContain("organization_id: tarefa.organization_id");
    expect(source).not.toContain('searchParams.get("organization_id")');
  });

  it("o aviso carrega `ref_kind: task` e o id da tarefa — é o par que a trava lê", () => {
    expect(source).toContain('ref_kind: "task"');
    expect(source).toContain("ref_id: tarefa.id");
  });

  it("a trava lê a MESMA ocasião que a escrita grava (categoria + tarefa + responsável + prazo)", () => {
    expect(source).toContain("chaveDoAviso(");
    expect(source.match(/chaveDoAviso\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source).toContain("para_user_id, task_reminder_due_at");
    expect(source).toContain("task_reminder_due_at: prazoDaOcasiao(tarefa.due_date)");
  });

  it("o push vai ao RESPONSÁVEL, e não à organização", () => {
    expect(source).toContain("enviarPushAoUsuario(tarefa.organization_id, responsavel");
  });

  it("o toque no push abre as tarefas do responsável", () => {
    expect(source).toContain("href: HREF_MINHAS_TAREFAS");
  });

  it("audit só quando houve efeito", () => {
    expect(source).toMatch(/if \(resultado\.avisadas > 0\) \{\s*void audit\(/);
  });
});

describe("a porta do WhatsApp é decidida ANTES de qualquer consulta", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("sem opt-in a rodada nem busca canal da organização", () => {
    const optIn = source.indexOf("if (pref.whatsapp)");
    const channel = source.indexOf("sessaoProntaParaEnvio(");
    expect(optIn).toBeGreaterThan(-1);
    expect(channel).toBeGreaterThan(-1);
    expect(optIn).toBeLessThan(channel);
  });

  it("o número da pessoa é procurado na forma em que o contato é gravado", () => {
    // The screen stores digits only; `contacts.phone_number` only accepts E.164 with `+`.
    // Comparing the raw number left the WhatsApp opt-in always at `sem_contato`.
    const busca = source.slice(source.indexOf('.from("contacts")'));
    expect(busca.slice(0, 400)).toContain('.in("phone_number", variantes)');
    expect(source).toContain("phoneLookupVariants(telefone)");
  });

  it("o número só de dígitos, como a tela grava, vira uma variante que o CHECK do contato aceita", () => {
    // `contacts_phone_e164_format` is `^\+\d{8,15}$`: without a variant in that shape
    // the search never matches, whatever the query text is.
    const e164 = /^\+\d{8,15}$/;
    expect(e164.test("5511999990000")).toBe(false);
    expect(phoneLookupVariants("5511999990000").some((v) => e164.test(v))).toBe(true);
  });

  it("o contato é buscado DENTRO da organização da tarefa", () => {
    const busca = source.slice(source.indexOf('.from("contacts")'));
    expect(busca.slice(0, 400)).toContain('.eq("organization_id", tarefa.organization_id)');
  });

  it("a decisão passa por `decidirWhatsappDoLembrete` — a regra mora no módulo puro", () => {
    expect(source).toContain("decidirWhatsappDoLembrete(");
  });

  it("o pulo do WhatsApp é registrado, nunca silencioso", () => {
    expect(source).toContain("pular(`whatsapp_${decisao.motivo}`)");
  });
});

describe("lembretesDaRodada — só quem ainda é da equipe recebe", () => {
  const dueSoon = () => task({ due_date: new Date(NOW.getTime() + 5 * MIN).toISOString() });

  it("responsável que saiu da organização não vira aviso", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: new Set<string>(), tarefas: [dueSoon()], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });

  it("vínculo ativo em OUTRA organização não conta", () => {
    const r = lembretesDaRodada(
      { membrosAtivos: new Set(["org-2:pessoa-1"]), tarefas: [dueSoon()], preferencias: NO_PREFERENCE, jaAvisados: NOTHING_SEEN },
      NOW,
    );
    expect(r).toEqual([]);
  });
});

describe("a varredura que alimenta a régua", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("tem PISO no prazo: vencida antiga não ocupa o teto da rodada", () => {
    expect(source).toMatch(/\.gte\("due_date", piso\)/);
    expect(source).toMatch(/\.lte\("due_date", corte\)/);
  });

  it("a janela vai de 1 dia atrás até a maior antecedência: o sentido do piso e do corte", () => {
    const { piso: floor, corte: cutoff } = janelaDaVarredura(NOW);
    const p = Date.parse(floor);
    const c = Date.parse(cutoff);
    expect(p).toBeLessThan(NOW.getTime());
    expect(c).toBeGreaterThan(NOW.getTime());
    const within = (ms: number) => ms >= p && ms <= c;
    expect(within(NOW.getTime() + 30 * MIN)).toBe(true); // due in 30 min
    expect(within(NOW.getTime() - 10 * MIN)).toBe(true); // was due 10 min ago
    expect(within(NOW.getTime() - 2 * 1440 * MIN)).toBe(false); // overdue by 2 days
  });

  it("lê o vínculo ATIVO de cada responsável", () => {
    const busca = source.slice(source.indexOf('.from("user_organizations")'));
    expect(source).toContain('.from("user_organizations")');
    expect(busca.slice(0, 300)).toContain('.is("revoked_at", null)');
  });
});

describe("avisoDaCentral — o aviso de prazo é do RESPONSÁVEL (doc 162, migration 0689)", () => {
  it("leva o responsável em para_user_id: o colega não vê, e o Marcar todos dele não resolve", () => {
    const row = avisoDaCentral({ tarefa: task({ assigned_to: "pessoa-7" }), categoria: "task_due" });
    expect(row.para_user_id).toBe("pessoa-7");
    expect(row.organization_id).toBe("org-1");
    expect(row).toMatchObject({ kind: "task_due", ref_kind: "task", ref_id: "t1" });
  });

  it("o título do item é o NOME da tarefa — a frase do push não vai para a Central", () => {
    for (const category of ["task_due", "task_overdue"] as const) {
      const row = avisoDaCentral({ tarefa: task({ title: "  Ligar para a Ana  " }), categoria: category });
      expect(row.title).toBe("Ligar para a Ana");
      expect(row).not.toHaveProperty("body");
    }
  });

  it("a rodada grava pela função, e não por um insert à mão que perderia o dono", () => {
    const source = readFileSync(join(__dirname, "route.ts"), "utf8");
    expect(source).toMatch(/\.from\("agent_inbox_items"\)\s*\.insert\(avisoDaCentral\(/);
  });
});

describe("o lembrete por telefone pede o canal que alcança o aparelho (#3358)", () => {
  const source = readFileSync(join(__dirname, "route.ts"), "utf8");

  it("a porta que escolhe a sessão recebe a preferência por telefone", () => {
    expect(source).toContain(
      "sessaoProntaParaEnvio(admin, tarefa.organization_id, { preferirTelefone: true })",
    );
  });

  it("a sessão escolhida é a MESMA que vai para `ensureConversation`", () => {
    // The preference only counts if it reaches sending: it's this `canalId` that opens the
    // conversation and the path the text goes out through.
    expect(source).toContain("ensureConversation(admin, tarefa.organization_id, contatoId, canalId)");
  });
});
