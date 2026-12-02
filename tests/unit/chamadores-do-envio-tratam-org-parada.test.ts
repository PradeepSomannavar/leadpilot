import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const HANDLES = "trata";

const CALLERS: Record<string, string> = {
  "app/api/v1/cron/agenda-reminder/route.ts": HANDLES, // tests/unit/lembrete-pula-org-parada.test.ts
  "app/api/v1/cron/task-reminder/route.ts": HANDLES, // app/api/v1/cron/task-reminder/route.test.ts (OrgNaoOperanteError in the WhatsApp catch)
  "lib/agenda/encaixe-supabase.ts":
    "configDaEspera já nega a org parada antes de oferecer; se a suspensão chegar no meio, o aviso devolve false e a vaga é solta, sem nada gravado como enviado",
  "lib/campanhas/rodada.ts": HANDLES,
  "lib/prospecting/worker.ts": HANDLES, // tests/unit/prospecting-worker.test.ts
  "lib/followup/enviar-texto-fixo.ts": HANDLES, // lib/followup/enviar-texto-fixo.test.ts
  "lib/agendamento-mensagem/envio.ts": HANDLES,
  "lib/agent-engine/edge/crm/send-message.ts":
    "propaga o 403 como ApiError; sendWithLedger relança a suspensão e o agent-worker encerra o job terminal",
  "app/api/v1/messages/route.ts": "rota de API: o ApiError 403 org_suspended vira a resposta JSON de quem chamou",
  "app/api/v1/messages/[id]/retry/route.ts":
    "rota de API: requireRole já recusa a org parada; se a suspensão chegar no meio, o ApiError devolve a linha ao estado lido e vira a resposta JSON",
  "app/api/v1/proposals/[id]/send/route.ts":
    "o catch devolve a proposta a rascunho; nada fica gravado como enviado, e a pessoa reenvia depois",
  "lib/ai/handoff/aviso-ao-lead.ts": "devolve avisado:false; é aviso de um instante, sem fila nem estado que sobreviva",
  "lib/agent-engine/agent/aviso-fora-do-horario.ts":
    "propaga ao chamador; o inbound-turn engole e só perde o aviso — nada gravado, sem retentativa, e o turno da org parada já é negado antes",
  "lib/ai/runtime/finalize.ts": "devolve null ao turno; o gate já nega a org parada antes de existir turno",
  "lib/automation/actions/send-ai-message.ts": "o desfecho vira failed na execução da regra; registro do instante, sem retentativa",
  "lib/automation/actions/send-whatsapp.ts": "o desfecho vira failed na execução da regra; registro do instante, sem retentativa",
  "lib/campanhas/acoes.ts": "ação disparada da tela: o erro sobe para quem clicou, sem estado gravado",
  "lib/mcp/tools/messages.ts": "ferramenta MCP: o erro sobe ao cliente; o token da org parada já é recusado antes",
  "lib/mcp/tools/start-conversation.ts": "ferramenta MCP: o erro sobe ao cliente; o token da org parada já é recusado antes",
  "lib/atendimento/satisfacao.ts": HANDLES, // tests/unit/pesquisa-de-satisfacao-no-encerramento.test.ts (OrgNaoOperanteError => pedida:false, request closed without a score, closing intact)
  "lib/inbox/encaminhar-mensagem.ts":
    "propaga o 403 org_suspended ao chamador da rota `forward`; nada é gravado — a linha do destino só nasce se o envio aceitar",
  "lib/ouvidoria/whatsapp.ts":
    "envio best-effort do fluxo: o 403 org_suspended (e qualquer falha de envio) vira log e o fluxo segue — sem fila, sem retentativa e sem desfecho gravado; a manifestação só nasce na confirmação",
};

const PORT = "app/api/v1/messages/_handler.ts";
const SOURCES = arquivosDeCodigo(["app", "lib", "workers"]).map((abs) => ({
  arquivo: caminhoRelativo(abs),
  fonte: readFileSync(abs, "utf8"),
}));
const WHO_CALLS = SOURCES.filter(({ arquivo: file, fonte: source }) => file !== PORT && /\bsendMessageHandler\(/.test(source))
  .map(({ arquivo: file }) => file)
  .sort();

describe("callers of sendMessageHandler × organization stopped", () => {
  it("the instrument sees callers (positive control)", () => {
    expect(WHO_CALLS).toContain("lib/campanhas/rodada.ts");
    expect(WHO_CALLS.length).toBeGreaterThanOrEqual(10);
  });

  it("every caller is on the list with the decision — and the list only has callers", () => {
    expect(WHO_CALLS).toEqual(Object.keys(CALLERS).sort());
  });

  it("whoever 'handles' distinguishes OrgNaoOperanteError in the file itself; who propagates says why", () => {
    for (const [file, decision] of Object.entries(CALLERS)) {
      if (decision === HANDLES) {
        const source = SOURCES.find((f) => f.arquivo === file)?.fonte ?? "";
        expect(source, `${file} diz que trata e não cita OrgNaoOperanteError`).toContain("OrgNaoOperanteError");
      } else {
        expect(decision.length, file).toBeGreaterThanOrEqual(20);
      }
    }
  });
});
