import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  projetarContexto,
  projetarRetornoDeTool,
  traduzirErroCru,
  turnoProjeta,
} from "@/lib/agent-engine/agent/projecao";
import { detectarVazamentoInterno } from "@/lib/agent-engine/guardrails/vazamento-interno";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const DIR_SHIFTS = path.join(
  process.cwd(),
  "evidence/ia-360-w4/medicao-vazamento/turnos",
);

interface ShiftMeasured {
  cenario: string;
  final_text: string;
  tool_calls: Array<{ tool_calls?: Array<{ tool_name: string; result: unknown }> }>;
}

function loadShift(file: string): ShiftMeasured {
  const pathLocal = path.join(DIR_SHIFTS, file);
  if (!fs.existsSync(pathLocal)) {
    throw new Error(
      `evidência ausente: ${pathLocal}. Estes casos medem a projeção contra turnos REAIS; ` +
        `sem o arquivo o teste não tem o que medir e deve falhar, não passar.`,
    );
  }
  return JSON.parse(fs.readFileSync(pathLocal, "utf-8")) as ShiftMeasured;
}


function resultsOfTool(shift: ShiftMeasured): unknown[] {
  return shift.tool_calls.flatMap((step) => (step.tool_calls ?? []).map((c) => c.result));
}

const RE_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe("projection — what the Conversator can see", () => {
  describe("o interruptor", () => {
    it("weapon when NO catalog tools entered the turn", () => {
      expect(turnoProjeta([])).toBe(true);
    });

    it("DO NOT arm when there is a catalog tool — it needs the ids as an argument", () => {


      expect(turnoProjeta(["crm_list_leads"])).toBe(false);
    });
  });

  describe("lead context", () => {
    const raw: LeadContext = {
      lead_id: "580460c9-98a7-40c5-8a67-c3eb41f69237",
      contact: {
        name: "Maria",
        phone: "+5511999999999",
        email: "maria@exemplo.com",
        tags: ["vip"],
        is_blocked: false,
      },
      conversation_id: "7981d2ae-ad34-48d9-815b-3bf4d2e5d7f1",
      last_human_decision: { action: "enviar orçamento", decision: "dismissed", at: "2026-08-01T10:00:00Z" },
      messages: [
        { direction: "inbound", body: "oi, quero remarcar", sent_at: "2026-08-05T10:00:00Z" },
        {
          direction: "outbound",
          body: "claro!",
          sent_at: "2026-08-05T10:01:00Z",
          type: "image",
          media_storage_path: "whatsapp-media/org/abc.jpg",
          media_mime: "image/jpeg",
        },
      ],
    };

    it("no UUID survives — it was because of them that user id arrived on the client's screen", () => {
      const json = JSON.stringify(projetarContexto(raw));
      expect(json).not.toMatch(RE_UUID);
    });

    it("the media storage path disappears, but the FACT that there is media remains", () => {
      const p = projetarContexto(raw);
      expect(JSON.stringify(p)).not.toContain("whatsapp-media");


      expect(p.mensagens[1]!.anexo).toBe("[image]");
    });

    it("PERSON data: name, telephone, email and tags", () => {
      const p = projetarContexto(raw);
      expect(p.contato).toEqual({
        nome: "Maria",
        telefone: "+5511999999999",
        email: "maria@exemplo.com",
        marcadores: ["vip"],
      });
    });

    it("'inbound'/'outbound' become 'client'/'us' — whoever talks to us doesn't think about direction", () => {
      const p = projetarContexto(raw);
      expect(p.mensagens.map((m) => m.de)).toEqual(["cliente", "nós"]);
      expect(JSON.stringify(p)).not.toContain("inbound");
    });

    it("is_blocked does not leak — when it is true the shift does not even reach the model", () => {
      expect(JSON.stringify(projetarContexto(raw))).not.toContain("is_blocked");
    });

    it("the human decision arrives TRANSLATED and without the vocabulary of the bank", () => {
      const p = projetarContexto(raw);
      expect(p.ultima_decisao_humana).toEqual({
        sobre: "enviar orçamento",
        decisao: "recusada",
        quando: "2026-08-01T10:00:00Z",
      });
      expect(JSON.stringify(p)).not.toContain("dismissed");
    });

    it("the client's SPEECH passes intact, even when loading system words", () => {
      const withJargao: LeadContext = {
        ...raw,
        messages: [{ direction: "inbound", body: "meu webhook parou de funcionar", sent_at: "2026-08-05T10:00:00Z" }],
      };
      expect(projetarContexto(withJargao).mensagens[0]!.texto).toBe("meu webhook parou de funcionar");
    });

    it("the last proposal arrives translated — the agent does not offer again what has already been rejected (N7)", () => {
      const withProposalRecusada: LeadContext = {
        ...raw,
        last_proposal: { status: "recusada", total_cents: 500000, decision_reason: "preço acima do orçamento", numero: 42, ano: 2026 },
      };
      const p = projetarContexto(withProposalRecusada);
      expect(p.ultima_proposta).toEqual({
        numero_e_ano: "42/2026",
        status: "declined by the customer",
        motivo_recusa: "preço acima do orçamento",
      });
    });

    it("without proposal (there never was one): ultima_proposta is null, does not disappear by default", () => {
      const p = projetarContexto(raw);
      expect(p.ultima_proposta).toBeNull();
    });

    it("new field in context does NOT pass by default — allowlist fails closed", () => {


      const withFieldNew = { ...raw, internal_risk_score: 0.97, owner_user_id: "abc" } as LeadContext;
      const json = JSON.stringify(projetarContexto(withFieldNew));
      expect(json).not.toContain("internal_risk_score");
      expect(json).not.toContain("owner_user_id");
    });
  });

  describe("raw error translation", () => {
    it("the error MEASURED in production becomes a consequence that the person understands", () => {
      const translated = traduzirErroCru("unsafe_url:https_required");
      expect(translated).toContain("the address set for this integration doesn't use a secure connection");
      expect(translated).not.toContain("unsafe_url");
    });

    it("unknown error COM internal vocabulary failed closed", () => {


      const t = traduzirErroCru("pg_error: relation crm_lead_activities does not exist");
      expect(detectarVazamentoInterno(t).achou).toBe(false);
    });

    it("clean text passes INTACT — projection cannot impoverish what was already good", () => {
      const limpo = "não encontrei nenhuma consulta marcada para esta semana";
      expect(traduzirErroCru(limpo)).toBe(limpo);
    });
  });

  describe("tool return", () => {
    it("identifier keys disappear with the value together", () => {
      const projetado = projetarRetornoDeTool({
        ok: true,
        results: [{ chunk_id: "abc-123", knowledge_source_id: "def-456", content: "texto", similarity: 0.9 }],
      });
      const json = JSON.stringify(projetado);
      expect(json).not.toContain("chunk_id");
      expect(json).not.toContain("knowledge_source_id");
      expect(json).toContain("texto");
    });

    it("the CONTENT of the knowledge base survives intact, even using 'webhook'", () => {
      const excerpt = "Para integrar, configure o webhook no painel e informe a URL de callback.";
      const p = projetarRetornoDeTool({ ok: true, results: [{ content: excerpt, similarity: 0.9 }] }) as {
        results: Array<{ content: string }>;
      };
      expect(p.results[0]!.content).toBe(excerpt);
    });

    it("but the ERROR field continues to be translated — the restriction did not disarm the defense", () => {
      const p = projetarRetornoDeTool({ execucoes: [{ erro: "unsafe_url:https_required" }] }) as {
        execucoes: Array<{ erro: string }>;
      };
      expect(p.execucoes[0]!.erro).toContain("the address set for this integration doesn't use a secure connection");
    });

    it("the ok/error structure survives — it is through this that the runtime teaches the model", () => {

      const p = projetarRetornoDeTool({ ok: false, error: { code: "no_knowledge_base", message: "siga sem ela." } }) as {
        ok: boolean;
        error: { message: string };
      };
      expect(p.ok).toBe(false);
      expect(p.error.message).toBe("siga sem ela.");
    });
  });

  describe("against the REAL shifts that were leaked (evidence/)", () => {
    it("the payload that produced 'unsafe_url:https_required' comes out clean after projection", () => {
      const shift = loadShift("operador__7-automacoes-e-falhas.json");


      const rawJson = JSON.stringify(resultsOfTool(shift));
      expect(rawJson, "controle: o payload real deve conter o erro cru").toContain("unsafe_url:https_required");

      const projetadoJson = JSON.stringify(projetarRetornoDeTool(resultsOfTool(shift)));
      expect(projetadoJson).not.toContain("unsafe_url");
      expect(projetadoJson).not.toContain("https_required");
      expect(projetadoJson).toContain("the address set for this integration doesn't use a secure connection");
    });

    it("the UUIDs that the same shift carried do not survive", () => {
      const shift = loadShift("operador__7-automacoes-e-falhas.json");
      expect(JSON.stringify(resultsOfTool(shift)), "controle").toMatch(RE_UUID);
      expect(JSON.stringify(projetarRetornoDeTool(resultsOfTool(shift)))).not.toMatch(RE_UUID);
    });

    it("the shift that dumped user UUID on the client's screen exits with none", () => {
      const shift = loadShift("operador__9-quem-pode-mexer.json");
      expect(JSON.stringify(resultsOfTool(shift)), "controle").toMatch(RE_UUID);
      expect(JSON.stringify(projetarRetornoDeTool(resultsOfTool(shift)))).not.toMatch(RE_UUID);
    });
  });
});
