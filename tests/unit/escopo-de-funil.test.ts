import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import {
  ALVO_DE_FUNIL,
  podeChamarFerramenta,
  podeOperarNoFunil,
  recusaParaOModelo,
} from "@/lib/leads/escopo-de-funil";

const FUNIL_A = "aaaaaaaa-0000-4000-8000-000000000001";
const FUNIL_B = "bbbbbbbb-0000-4000-8000-000000000002";

/** Resolve o funil sem tocar banco — a decisão é pura, o transporte é do chamador. */
const resolveFixo = (p: string | null) => async () => p;

describe("a decisão", () => {
  it("escopo VAZIO recusa — e o motivo é 'ninguém configurou', não 'não é seu'", () => {
    const v = podeOperarNoFunil([], FUNIL_A);
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("escopo_vazio");
  });

  it("nulo e indefinido também são vazio — o clone sem a coluna nasce fechado", () => {
    // `pipelineIds: r.pipeline_ids ?? []` no runtime cobre o clone que ainda não
    // aplicou a migration. A direção segura é agir de menos.
    expect(podeOperarNoFunil(null, FUNIL_A).permitido).toBe(false);
    expect(podeOperarNoFunil(undefined, FUNIL_A).permitido).toBe(false);
  });

  it("funil marcado passa; funil de fora é recusado COM o id", () => {
    expect(podeOperarNoFunil([FUNIL_A], FUNIL_A).permitido).toBe(true);
    const v = podeOperarNoFunil([FUNIL_A], FUNIL_B);
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
    // O id vai junto para o aviso na Central poder dizer QUAL funil.
    expect(v).toHaveProperty("pipelineId", FUNIL_B);
  });

  it("marcar VÁRIOS funis funciona — a org tem mais de um time", () => {
    expect(podeOperarNoFunil([FUNIL_A, FUNIL_B], FUNIL_B).permitido).toBe(true);
  });
});

describe("a chamada de ferramenta", () => {
  const base = { escopo: [FUNIL_A], ehEscrita: true, resolvePipelineDoLead: resolveFixo(FUNIL_B) };

  it("LEITURA não é escopada — e a consequência está declarada", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_list_leads",
      argumentos: {},
      ehEscrita: false,
    });
    expect(v.permitido).toBe(true);
  });

  it("`crm_create_lead` usa o funil que veio NO ARGUMENTO", async () => {
    const dentro = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_create_lead",
      argumentos: { pipeline_id: FUNIL_A },
    });
    expect(dentro.permitido).toBe(true);

    const fora = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_create_lead",
      argumentos: { pipeline_id: FUNIL_B },
    });
    expect(fora.permitido, "criar card no funil de outro time").toBe(false);
  });

  it("`crm_move_lead_stage` resolve o funil PELO LEAD", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_move_lead_stage",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000001" },
      resolvePipelineDoLead: resolveFixo(FUNIL_B),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
  });

  it("`crm_close_demand` é escopado — encerrar é a escrita de MAIOR dano", async () => {
    // Não aparece na frase "mover card", e é a que tira o negócio do radar e
    // das cobranças. Um escopo que a esquecesse protegeria o menos importante.
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_close_demand",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000002" },
      resolvePipelineDoLead: resolveFixo(FUNIL_B),
    });
    expect(v.permitido).toBe(false);
  });

  it("`crm_manage_tags` só é escopado quando o alvo É um lead", async () => {
    const conversa = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_manage_tags",
      argumentos: { target_kind: "conversation", target_id: "x" },
    });
    expect(conversa.permitido, "taguear conversa não tem funil").toBe(true);

    const lead = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_manage_tags",
      argumentos: { target_kind: "lead", target_id: "1eadaaaa-0000-4000-8000-000000000003" },
      resolvePipelineDoLead: resolveFixo(FUNIL_B),
    });
    expect(lead.permitido, "marcar o card do outro time é escrita no funil dele").toBe(false);
  });

  it("enviar mensagem NÃO é escopado por funil — conversar não é mexer em card", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_send_whatsapp_message",
      argumentos: {},
    });
    expect(v.permitido).toBe(true);
  });

  it("ERRO ao resolver o funil vira `indisponivel`, NUNCA 'fora do escopo'", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_move_lead_stage",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000004" },
      resolvePipelineDoLead: async () => {
        throw new Error("timeout no banco");
      },
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
  });

  it("lead que não existe também é `indisponivel` — quem responde 404 é o handler", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_move_lead_stage",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000005" },
      resolvePipelineDoLead: resolveFixo(null),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
  });

  it("escrita NÃO CLASSIFICADA é recusada — vacuidade", async () => {
    // O contrário (liberar o desconhecido) faria toda ferramenta nova nascer
    // fora do gate, que é exatamente como um escopo morre em silêncio.
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_ferramenta_que_alguem_criou_ontem",
      argumentos: {},
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("ferramenta_nao_classificada");
  });

  it("`funil_vem_do_lead` SEM `lead_id` PASSA — decisão, não esquecimento", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_schedule_followup",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000001" },
    });
    expect(v.permitido).toBe(true);
  });

  it("`funil_vem_do_contato` COM negócio aberto escopa de verdade", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000001" },
      resolveLeadDoContato: async () => ({ tipo: "lead", leadId: "1ead-x" }),
      resolvePipelineDoLead: resolveFixo(FUNIL_B),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
  });

  it("contato SEM negócio aberto LIBERA — e é decisão, não fall-through", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000002" },
      resolveLeadDoContato: async () => ({ tipo: "sem_lead" }),
    });
    expect(v.permitido).toBe(true);
  });

  it("contato com VÁRIOS negócios abertos recusa — e o motivo diz quantos", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000003" },
      resolveLeadDoContato: async () => ({ tipo: "ambiguo", quantos: 2 }),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
    if (v.motivo !== "indisponivel") return;
    expect(v.detalhe).toMatch(/contact with 2 open deals:/);
  });

  it("⚠️ SEM o resolvedor, RECUSA — dependência que falta não vira liberação", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_book_appointment",
      argumentos: { contact_id: "c0a7aaaa-0000-4000-8000-000000000004" },
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("indisponivel");
    if (v.motivo !== "indisponivel") return;
    expect(v.detalhe).toMatch(/resolvedor de contato ausente/);
  });

  it("...e COM `lead_id` fora do escopo ela recusa — o gate não passa tudo", async () => {
    const v = await podeChamarFerramenta({
      ...base,
      ferramenta: "crm_schedule_followup",
      argumentos: { lead_id: "1eadaaaa-0000-4000-8000-000000000003" },
      resolvePipelineDoLead: resolveFixo(FUNIL_B),
    });
    expect(v.permitido).toBe(false);
    if (v.permitido) return;
    expect(v.motivo).toBe("funil_fora_do_escopo");
  });
});

describe("o que o modelo lê", () => {
  it("as duas recusas dizem coisas DIFERENTES", () => {
    const vazio = recusaParaOModelo(podeOperarNoFunil([], FUNIL_A));
    const fora = recusaParaOModelo(podeOperarNoFunil([FUNIL_A], FUNIL_B));
    expect(vazio).not.toBe(fora);
    // Acidente de configuração: aponta para quem resolve.
    expect(vazio).toMatch(/Don't try another way — whoever looks after the system needs to enable it in the settings\./i);
    // Restrição deliberada: a configuração está certa e funcionou.
    expect(fora).toMatch(/this deal is in a pipeline outside your remit\./i);
  });

  it("nenhuma recusa vaza nome de coluna ou de tabela", () => {
    // O texto vai para o modelo, e o modelo às vezes o repete ao cliente — a
    // doença que a spec 16 mediu em 30% dos turnos.
    for (const v of [
      podeOperarNoFunil([], FUNIL_A),
      podeOperarNoFunil([FUNIL_A], FUNIL_B),
      { permitido: false as const, motivo: "indisponivel" as const },
    ]) {
      const txt = recusaParaOModelo(v) ?? "";
      expect(txt).not.toMatch(/pipeline_id|crm_leads|uuid|escopo_vazio|null/i);
    }
  });

  it("permitido não gera texto nenhum", () => {
    expect(recusaParaOModelo({ permitido: true })).toBeNull();
  });
});

describe("VACUIDADE — nenhuma escrita escapa da tabela", () => {
  it("toda ferramenta de escrita do catálogo está classificada", () => {
    const escritas = TOOL_CATALOG.filter((t) => t.category === "write").map((t) => t.name);
    const semClassificacao = escritas.filter((n) => ALVO_DE_FUNIL[n] === undefined).sort();

    expect(
      semClassificacao,
      `\nEstas escritas não dizem onde está o funil delas — classifique em ALVO_DE_FUNIL:\n${semClassificacao.join("\n")}\n`,
    ).toEqual([]);
  });

  it("o catálogo TEM escritas — controle positivo do caso acima", () => {
    const escritas = TOOL_CATALOG.filter((t) => t.category === "write");
    expect(escritas.length, "esperava ferramentas de escrita no catálogo").toBeGreaterThan(10);
  });

  it("a tabela não classifica ferramenta que não existe mais", () => {
    // O outro lado do envelhecimento: entrada órfã dá a impressão de cobertura
    // que não existe.
    const nomes = new Set(allTools.map((t) => t.name));
    const orfas = Object.keys(ALVO_DE_FUNIL).filter((n) => !nomes.has(n));
    expect(orfas, `entradas de ALVO_DE_FUNIL sem ferramenta correspondente: ${orfas.join(", ")}`).toEqual(
      [],
    );
  });
});
