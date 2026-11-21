import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { catalogEntry } from "@/lib/mcp/tools/catalog";
import { ROLE_RANK, type Role } from "@/lib/auth/types";

const RAIZ = join(__dirname, "..", "..");

const PAPEL_DO_AGENTE_PUBLICADO: Role = "ai_operator";

const INALCANCAVEIS_CONHECIDAS: ReadonlyArray<string> = [];

const ESCRITA_QUE_E_TRABALHO_DE_ATENDENTE: ReadonlyArray<string> = [
  // `app/api/v1/leads/` — POST exige `agent`. Um atendente cria negócio pela tela.
  "crm_create_lead",
  // `app/api/v1/leads/[id]/retomar/` — POST exige `agent` (issue #1538).
  "crm_retomar_lead",
  // `app/api/v1/leads/[id]/` — PATCH exige `agent`.
  "crm_update_lead",
  "crm_propose_lead_fields_from_document",
  // `app/api/v1/leads/[id]/move/` — exige `agent`. Mover card é o trabalho do dia.
  "crm_move_lead_stage",
  // `app/api/v1/messages/` — exige `agent`. Responder cliente é o trabalho do dia.
  "crm_send_whatsapp_message",
  "crm_send_material",
  // `app/api/v1/ai/cases/[id]/reply/` — POST exige `agent`. Registrar no chamado
  // é o trabalho de quem atende (paridade medida na integração do papel novo).
  "crm_add_case_note",
  "crm_propose_contact_field",
  // `app/api/v1/ai/cases/[id]/` — exige `agent`.
  "crm_close_human_case",
  "crm_resume_ai_attendance",
  // `app/api/v1/leads/[id]/lose/` — POST exige `agent`. Encerrar demanda que o
  // cliente declarou encerrada é o trabalho do dia (paridade medida na W2→base).
  "crm_close_demand",
  // `app/api/v1/leads/[id]/reactivation/` — POST exige `agent`.
  "crm_propose_reactivation",
  // `app/api/v1/conversations/[id]/assign` — exige `agent`: é a fila.
  "crm_assign_conversation",
  "crm_set_conversation_sector",
  // `app/api/v1/conversation-tags` é leitura `viewer`; marcar conversa é trabalho
  // de atendente e o dano máximo é um filtro sujo, reversível na tela.
  "crm_manage_tags",
  "crm_draft_proposal",
  "crm_create_conversation_draft",
];

function alcancavelPeloAgente(requiresRole: Role): boolean {
  return ROLE_RANK[PAPEL_DO_AGENTE_PUBLICADO] >= ROLE_RANK[requiresRole];
}

describe("catálogo de tools — papel exigido e alcance real do agente", () => {
  it("tem pelo menos uma tool (guarda de vacuidade)", () => {
    // Sem isto, um catálogo vazio faria as asserções abaixo passarem por
    // ausência de dado — o falso verde mais barato que existe.
    expect(allTools.length).toBeGreaterThan(0);
  });

  it("nenhuma capacidade nasce inalcançável POR ACIDENTE", () => {
    const acidentais = allTools
      .filter((t) => !alcancavelPeloAgente(t.requiresRole))
      .filter((t) => !catalogEntry(t.name)?.apenasHumano)
      .map((t) => t.name)
      .sort();
    expect(acidentais).toEqual([...INALCANCAVEIS_CONHECIDAS].sort());
  });

  it("capacidade marcada como operada por pessoa está mesmo fora do alcance do agente", () => {
    const mentirosas = allTools
      .filter((t) => catalogEntry(t.name)?.apenasHumano)
      .filter((t) => alcancavelPeloAgente(t.requiresRole))
      .map((t) => t.name);
    expect(mentirosas).toEqual([]);
  });

  it("escrita que muda a casa não entra no alcance do agente por atalho", () => {
    const frouxas = allTools
      .filter((t) => t.category === "write")
      .filter((t) => !ESCRITA_QUE_E_TRABALHO_DE_ATENDENTE.includes(t.name))
      // Piso `ai_operator`, não `manager`. Não é afrouxamento: `ai_operator`
      // vive só no escopo do token efêmero e NUNCA em `user_organizations`,
      // então nenhuma PESSOA o alcança — que é o que esta guarda protege. O
      // que muda é o agente passar a alcançar, deliberadamente.
      .filter((t) => ROLE_RANK[t.requiresRole] < ROLE_RANK.ai_operator)
      .map((t) => `${t.name} exige apenas '${t.requiresRole}'`);
    expect(frouxas).toEqual([]);
  });

  it("as duas listas não guardam nome que já saiu do catálogo", () => {
    // Sem esta guarda, uma exceção sobreviveria à tool que a justificava e
    // passaria a autorizar, em silêncio, a próxima que reusasse o nome.
    const nomes = new Set(allTools.map((t) => t.name));
    const orfas = [...ESCRITA_QUE_E_TRABALHO_DE_ATENDENTE, ...INALCANCAVEIS_CONHECIDAS].filter(
      (n) => !nomes.has(n),
    );
    expect(orfas).toEqual([]);
  });

  it("dívida declarada não esconde capacidade já consertada", () => {
    const porNome = new Map(allTools.map((t) => [t.name, t]));
    const jaResolvidas = INALCANCAVEIS_CONHECIDAS.filter((nome) => {
      const t = porNome.get(nome);
      // Tool removida do catálogo também sai da dívida — senão a lista
      // sobreviveria à própria capacidade.
      return t === undefined || alcancavelPeloAgente(t.requiresRole);
    });
    expect(jaResolvidas).toEqual([]);
  });

  it("o mint do token efêmero ainda grava o papel que este teste assume", () => {
    const fonte = readFileSync(join(RAIZ, "lib/ai/runtime/mcp_token.ts"), "utf8");
    expect(fonte).toContain(`"role:${PAPEL_DO_AGENTE_PUBLICADO}"`);

    const runtime = readFileSync(join(RAIZ, "lib/ai/runtime/agent.ts"), "utf8");
    expect(runtime).toContain(`\`agent_run:\${run.id}\``);
    expect(runtime).toContain(`"role:${PAPEL_DO_AGENTE_PUBLICADO}"`);
  });
});
