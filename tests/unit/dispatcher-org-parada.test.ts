import { describe, expect, it, vi } from "vitest";

import {
  dispatchEvent,
  getRegisteredHandlers,
  registerHandler,
  type EventHandler,
  type EventRow,
} from "@/lib/event-log/dispatcher";
import { drainEventLog } from "@/lib/event-log/drain";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { pinoReintentoHandler } from "@/lib/channels/zernio/pino-reintento.handler";
import { reenvioDesaceleradoHandler } from "@/lib/messaging/reenvio-desacelerado.handler";
import { automationRulesHandler } from "@/lib/automation/engine.handler";
import { campanhaRespostaHandler } from "@/lib/campanhas/resposta.handler";
import { cobrancaSinalHandler } from "@/lib/cobranca/sinal.handler";
import { conversaoDeVendaHandler } from "@/lib/conversoes/envio.handler";
import { conversaoDeQualificacaoHandler } from "@/lib/conversoes/qualificacao.handler";
import { conversaoDeEtapaMetaHandler } from "@/lib/conversoes/etapa-meta.handler";
import { conversaoDeNascimentoMetaHandler } from "@/lib/conversoes/nascimento-meta.handler";
import { conversaoDeCliqueMetaHandler } from "@/lib/conversoes/clique-meta.handler";
import { avisoDeAgendamentoNoWhatsAppHandler } from "@/lib/agenda/aviso-de-agendamento.handler";
import { avisoDeCasoAoSuporteHandler } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { avisoDeHandoffHandler } from "@/lib/escalacao/aviso-de-handoff.handler";
import { casoNaCentralHandler } from "@/lib/escalacao/caso-na-central.handler";
import { followupGatilhoCasoHandler } from "@/lib/followup/gatilho-caso.handler";
import { followupGatilhoEtapaHandler } from "@/lib/followup/gatilho-etapa.handler";
import { followupGatilhoLeadHandler } from "@/lib/followup/gatilho-lead.handler";
import { followupGatilhoPresencaHandler } from "@/lib/followup/gatilho-presenca.handler";
import { followupGatilhoRetornoHandler } from "@/lib/followup/gatilho-retorno.handler";
import { followupReactivityHandler } from "@/lib/followup/reactivity.handler";
import { followupSaidaDaEtapaHandler } from "@/lib/followup/saida-da-etapa.handler";
import { avisoDeEtapaHandler } from "@/lib/leads/aviso-de-etapa.handler";
import { avisoAoDonoDaCarteira } from "@/lib/carteira/aviso-ao-dono";
import { comandaDoGanhoHandler } from "@/lib/financeiro/comanda-do-ganho.handler";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { avisoDePropostaNoWhatsAppHandler } from "@/lib/propostas/aviso-no-whatsapp.handler";
import { aiHandoffFromSentimentHandler } from "@/workers/ai-handoff-from-sentiment.handler";
import { aiResponseHandler } from "@/workers/ai-response-worker.handler";
import { aiSentimentHandler } from "@/workers/ai-sentiment-worker.handler";
import { lgpdExportHandler } from "@/workers/lgpd-export-worker.handler";
import { lgpdRedactHandler } from "@/workers/lgpd-redact-worker.handler";
import { mediaDeriveHandler } from "@/workers/media-derive-worker.handler";
import { mediaPersistHandler } from "@/workers/media-persist-worker.handler";
import { ragIndexerHandler } from "@/workers/rag-indexer.handler";

const WHEEL: EventHandler[] = [
  followupReactivityHandler,
  campanhaRespostaHandler,
  avisoDeEtapaHandler,
  casoNaCentralHandler,
  comandaDoGanhoHandler,
  mediaPersistHandler,
  lgpdExportHandler,
  lgpdRedactHandler,
  cobrancaSinalHandler,


  avisoAoDonoDaCarteira,
  followupSaidaDaEtapaHandler,
];

const JUMP: EventHandler[] = [
  aiResponseHandler,
  aiSentimentHandler,
  aiHandoffFromSentimentHandler,
  ragIndexerHandler,
  mediaDeriveHandler,
  automationRulesHandler,
  followupGatilhoRetornoHandler,
  followupGatilhoEtapaHandler,
  followupGatilhoLeadHandler,
  followupGatilhoCasoHandler,
  followupGatilhoPresencaHandler,
  webPushInboundHandler,
  avisoDeCasoAoSuporteHandler,
  avisoDeHandoffHandler,
  avisoDePropostaNoWhatsAppHandler,
  avisoDeAgendamentoNoWhatsAppHandler,
  conversaoDeVendaHandler,
  conversaoDeQualificacaoHandler,
  conversaoDeEtapaMetaHandler,
  conversaoDeNascimentoMetaHandler,
  conversaoDeCliqueMetaHandler,
  pinoReintentoHandler,

  reenvioDesaceleradoHandler,
];

const PREFIX_OF_TEST = "teste-org-parada";
const EVENT_OF_TEST = "teste.org_parada";
const handleWheel = vi.fn(async () => ({ consumer_key: `${PREFIX_OF_TEST}-roda`, status: "ok" as const }));
const handleJump = vi.fn(async () => ({ consumer_key: `${PREFIX_OF_TEST}-pula`, status: "ok" as const }));
registerHandler({ key: `${PREFIX_OF_TEST}-roda`, events: [EVENT_OF_TEST], naOrgParada: "roda", handle: handleWheel });
registerHandler({ key: `${PREFIX_OF_TEST}-pula`, events: [EVENT_OF_TEST], naOrgParada: "pula", handle: handleJump });

function row(): EventRow {
  return {
    id: "ev-1",
    organization_id: "org-1",
    event_type: EVENT_OF_TEST,
    entity_kind: "teste",
    entity_id: null,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date().toISOString(),
  };
}

type Answer = { data: unknown; error: { message: string } | null };


function dublarAdmin(opts: {
  linhas: EventRow[];
  orgs: Array<{ id: string; status: string }> | { erro: string };
}) {
  const updates: Array<{ tabela: string; payload: Record<string, unknown> }> = [];
  const from = (table: string) => {
    let isUpdate = false;
    let askProcessing = false;
    const q: Record<string, unknown> = {
      select: () => q,
      update: (payload: Record<string, unknown>) => {
        isUpdate = true;
        updates.push({ tabela: table, payload });
        return q;
      },
      eq: (column: string, value: unknown) => {
        if (column === "status" && value === "processing") askProcessing = true;
        return q;
      },
      lt: () => q,
      or: () => q,
      in: () => q,
      order: () => q,
      limit: () => q,
      then: (resolve: (r: Answer) => unknown) => {
        if (isUpdate) return resolve({ data: [{ id: "ev-1" }], error: null });
        if (table === "organizations") {
          return resolve(
            "erro" in opts.orgs
              ? { data: null, error: { message: opts.orgs.erro } }
              : { data: opts.orgs, error: null },
          );
        }
        if (table === "event_log") return resolve({ data: askProcessing ? [] : opts.linhas, error: null });
        return resolve({ data: null, error: null });
      },
    };
    return q;
  };
  return { admin: { from } as never, updates };
}

describe("literal classification of registered handlers", () => {
  it.each(WHEEL.map((h) => [h.key, h] as const))("%s runs in stopped org", (key, h) => {
    expect(h.naOrgParada).toBe("roda");
  });

  it.each(JUMP.map((h) => [h.key, h] as const))("%s jumps into the stopped org", (key, h) => {
    expect(h.naOrgParada).toBe("pula");
  });

  it("the literal list covers the production record EXACTLY — new handler must enter here", () => {
    ensureHandlersRegistered();
    const registered = getRegisteredHandlers()
      .map((h) => h.key)
      .filter((k) => !k.startsWith(PREFIX_OF_TEST))
      .sort();
    expect(registered).toEqual([...WHEEL, ...JUMP].map((h) => h.key).sort());
  });
});

describe("dispatchEvent × org stop", () => {
  it("stopped org: 'pula' becomes skipped/org_nao_operante WITHOUT running; 'wheel' wheel", async () => {
    handleWheel.mockClear();
    handleJump.mockClear();
    const r = await dispatchEvent(row(), { orgParada: true });
    expect(handleJump).not.toHaveBeenCalled();
    expect(handleWheel).toHaveBeenCalledOnce();
    expect(r).toContainEqual({
      consumer_key: `${PREFIX_OF_TEST}-pula`,
      status: "skipped",
      detail: "org_nao_operante",
    });
  });

  it("org operating: both run (control)", async () => {
    handleWheel.mockClear();
    handleJump.mockClear();
    await dispatchEvent(row(), { orgParada: false });
    expect(handleJump).toHaveBeenCalledOnce();
    expect(handleWheel).toHaveBeenCalledOnce();
  });
});

describe("drainEventLog reads status of batch orgs", () => {
  it("org stop: 'pula' enters consumed_by and the event closes done — does not return on reactivation", async () => {
    handleJump.mockClear();
    const { admin, updates } = dublarAdmin({ linhas: [row()], orgs: [{ id: "org-1", status: "suspended" }] });
    const summary = await drainEventLog(admin);
    const end = updates.filter((u) => u.tabela === "event_log").pop()!.payload;
    expect(end.status).toBe("done");
    expect(end.consumed_by).toEqual(
      expect.arrayContaining([`${PREFIX_OF_TEST}-pula`, `${PREFIX_OF_TEST}-roda`]),
    );
    expect(String(end.last_error)).toContain(`${PREFIX_OF_TEST}-pula: org_nao_operante`);
    expect(handleJump).not.toHaveBeenCalled();
    expect(summary.pulados).toContain(`${EVENT_OF_TEST}/${PREFIX_OF_TEST}-pula: org_nao_operante`);
  });

  it("operating org: the 'jump' handler runs and the event closes done with the key in consumed_by, without org_nao_operante", async () => {
    handleJump.mockClear();
    const { admin, updates } = dublarAdmin({ linhas: [row()], orgs: [{ id: "org-1", status: "active" }] });
    const summary = await drainEventLog(admin);
    const end = updates.filter((u) => u.tabela === "event_log").pop()!.payload;
    expect(handleJump).toHaveBeenCalledOnce();
    expect(end.status).toBe("done");
    expect(end.consumed_by).toEqual(expect.arrayContaining([`${PREFIX_OF_TEST}-pula`]));
    expect(String(end.last_error ?? "")).not.toContain("org_nao_operante");
    expect(summary.pulados ?? []).not.toContain(`${EVENT_OF_TEST}/${PREFIX_OF_TEST}-pula: org_nao_operante`);
  });

  it("org that does not return from reading counts as stopped (closed failure)", async () => {
    handleJump.mockClear();
    const { admin } = dublarAdmin({ linhas: [row()], orgs: [] });
    await drainEventLog(admin);
    expect(handleJump).not.toHaveBeenCalled();
  });

  it("status reading fails: nothing is claimed, batch waits for next tick", async () => {
    handleJump.mockClear();
    handleWheel.mockClear();
    const { admin, updates } = dublarAdmin({ linhas: [row()], orgs: { erro: "connection reset" } });
    await drainEventLog(admin);
    expect(updates.some((u) => u.payload.status === "processing")).toBe(false);
    expect(handleJump).not.toHaveBeenCalled();
    expect(handleWheel).not.toHaveBeenCalled();
  });
});
