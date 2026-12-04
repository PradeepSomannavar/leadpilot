import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { portaDaAplicacao } from "@/lib/db";
import type { createAdminClient } from "@/lib/supabase/admin";
import { configuracaoPadrao } from "./exemplos";
import { verifyCadenciaLink } from "./token";
import { processarCadencias } from "./worker";
import type { Passo } from "./tipos";

const mocks = vi.hoisted(() => ({ modulo: vi.fn(), empresa: vi.fn(), enviar: vi.fn(), atividade: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: mocks.modulo }));
vi.mock("./modulo", () => ({ cadenciasLigadas: mocks.empresa }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/tarefas/atividade", () => ({ registraAtividadeDaTarefa: mocks.atividade }));
vi.mock("@/lib/email/roteador", () => ({ sendEmail: mocks.enviar }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true, count: 1 }) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://cadencias.test", CADENCIA_LIMITE_EMAILS_POR_DIA: 60 } }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
const now = new Date("2026-10-26T15:00:00Z");
const email: Passo = { id: "email-1", tipo: "email", assunto: "Olá {{primeiro_nome}}", corpo: "Uma mensagem sintética", mesmaConversa: false };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const RECIPIENT = id(90);


function workbench(options: { consentimento?: boolean; pendente?: string; falhaAoAvancar?: boolean; passos?: Passo[] } = {}) {
  const enrollment: Record<string, unknown> = { id: id(1), organization_id: id(2), cadence_id: id(3), lead_id: id(4), contact_id: id(5), passo_atual_id: null, ultimo_email_em: null, ultimo_email_passo_id: null, aberturas: 0, aberturas_ultimo_email: 0, emails_enviados: 0, tentativas: 0, inscrito_por: null, rastreio_consentido: options.consentimento ?? false, envio_pendente_passo_id: options.pendente ?? null, status: "ativa", proximo_em: now.toISOString(), processando_ate: null };
  const events: Record<string, unknown>[] = [];
  const tasks: Record<string, unknown>[] = [];
  let reads = 0;
  function from(table: string) {
    reads++;
    let patch: Record<string, unknown> | null = null;
    let insertion: Record<string, unknown> | null = null;
    const filters: [string, unknown][] = [];
    const execute = () => {
      if (table === "email_cadences") return { data: { id: id(3), status: "ativa", passos: options.passos ?? [email], configuracao: configuracaoPadrao() }, error: null };
      if (table === "contacts") return { data: { email: "pessoa@synthetic.test", name: "Pessoa Sintética", display_name: "Pessoa Sintética", is_anonymized: false }, error: null };
      if (table === "crm_leads") return { data: { owner_user_id: null, status: "open" }, error: null };
      if (table === "crm_tasks") { if (insertion) tasks.push(insertion); return { data: { ...insertion, id: id(6) }, error: null }; }
      if (table === "email_cadence_events") { if (insertion) events.push(insertion); return { data: null, error: null }; }
      if (table === "email_cadence_enrollments") {
        if (!patch) return { data: enrollment.status === "ativa" ? [{ ...enrollment }] : [], error: null };
        if (filters.some(([field, valueLocal]) => enrollment[field] !== valueLocal)) return { data: null, error: null };
        if (options.falhaAoAvancar && "emails_enviados" in patch) return { data: null, error: { code: "synthetic_failure" } };
        Object.assign(enrollment, patch);
        return { data: { id: enrollment.id }, error: null };
      }
      throw new Error(`Tabela inesperada: ${table}`);
    };
    const q = {
      select: () => q, limit: () => q, lte: () => q, or: () => q,
      eq: (field: string, valueLocal: unknown) => { filters.push([field, valueLocal]); return q; },
      is: (field: string, valueLocal: unknown) => { filters.push([field, valueLocal]); return q; },
      update: (v: Record<string, unknown>) => { patch = v; return q; },
      insert: (v: Record<string, unknown>) => { insertion = v; return q; },
      maybeSingle: async () => execute(), single: async () => execute(),
      then: (resolve: (value: ReturnType<typeof execute>) => unknown) => Promise.resolve(execute()).then(resolve),
    };
    return q;
  }
  let sequence = 7;
  const rpc = async (name: string, args: Record<string, unknown>) => {
    reads++;
    if (name === "fn_cadencias_reivindicar") {
      const instant = String(args.p_agora);
      if (enrollment.status !== "ativa" || String(enrollment.proximo_em) > instant) return { data: [], error: null };
      const token = id(sequence++);
      enrollment.processamento_id = token;
      return { data: [{ ...enrollment }], error: null };
    }
    if (name === "fn_cadencia_reservar_destinatario") {
      if (enrollment.status !== "ativa" || enrollment.processamento_id !== args.p_processamento_id || enrollment.envio_pendente_passo_id !== null) return { data: null, error: { message: "cadencia_claim_lost" } };
      enrollment.envio_pendente_passo_id = args.p_passo_id;
      return { data: { destinatario_id: RECIPIENT, email: "reservado@synthetic.test" }, error: null };
    }
    if (name === "fn_cadencia_criar_tarefa") {
      const previous = events.find((e) => e.tipo === "tarefa_criada" && e.passo_id === args.p_passo_id);
      if (previous) return { data: { criada_agora: false, tarefa: tasks[0] }, error: null };
      const task = { id: id(6), title: args.p_titulo, due_date: args.p_due_date, priority: "medium", lead_id: enrollment.lead_id, contact_id: enrollment.contact_id, created_by: null };
      tasks.push(task); events.push({ tipo: "tarefa_criada", passo_id: args.p_passo_id });
      return { data: { criada_agora: true, tarefa: task }, error: null };
    }
    throw new Error(`RPC inesperada: ${name}`);
  };
  return { admin: { from, rpc } as unknown as ReturnType<typeof createAdminClient>, inscricao: enrollment, eventos: events, tarefas: tasks, leituras: () => reads };
}
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("INTERNAL_SECRET", "segredo-sintetico-para-provar-o-motor");
  mocks.modulo.mockResolvedValue(true); mocks.empresa.mockResolvedValue(true); mocks.enviar.mockResolvedValue({ ok: true, via: "smtp" });
});
describe("cadence worker effects", () => {
  it("one-business-day wait started Friday night uses Monday in the cadence timezone", async () => {
    expect(configuracaoPadrao().fuso).toBe("America/Sao_Paulo");
    const localFriday = new Date("2026-11-14T01:30:00.000Z");
    const b = workbench({ passos: [{ id: "espera-1", tipo: "espera", diasUteis: 1 }, email] });
    const r = await processarCadencias(b.admin, localFriday, "request-sintetico");
    expect(r.processadas).toBe(1);
    expect(r.falhas).toBe(0);
    expect(b.inscricao.passo_atual_id).toBe("email-1");
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(b.inscricao.proximo_em).toBe("2026-11-17T01:30:00.000Z");
  });
  it("a one-business-day task deadline does not expire on local Sunday", async () => {
    expect(configuracaoPadrao().fuso).toBe("America/Sao_Paulo");
    const localFriday = new Date("2026-11-14T01:30:00.000Z");
    const b = workbench({ passos: [{ id: "tarefa-1", tipo: "tarefa", titulo: "Ligar para {{primeiro_nome}}", prazoDias: 1 }, email] });
    const r = await processarCadencias(b.admin, localFriday, "request-sintetico");
    expect(r.processadas).toBe(1);
    expect(r.falhas).toBe(0);
    expect(b.tarefas).toHaveLength(1);
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(b.tarefas[0]!.due_date).toBe("2026-11-17T01:30:00.000Z");
  });
  it("absent module queries no tables and sends nothing", async () => {
    mocks.modulo.mockResolvedValue(false); const b = workbench();
    await processarCadencias(b.admin, now, "request-sintetico");
    expect(b.leituras()).toBe(0); expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("disabled company and out-of-window time send nothing", async () => {
    const b = workbench(); mocks.empresa.mockResolvedValue(false);
    await processarCadencias(b.admin, now, "request-sintetico");
    expect(mocks.enviar).not.toHaveBeenCalled();
    mocks.empresa.mockResolvedValue(true);
    await processarCadencias(b.admin, new Date("2026-10-26T22:00:00Z"), "request-sintetico");
    expect(mocks.enviar).not.toHaveBeenCalled(); expect(b.inscricao.status).toBe("ativa");
  });
  it("without authorization, sends unsubscribe without pixel and accounts for the last send", async () => {
    const b = workbench(); const r = await processarCadencias(b.admin, now, "request-sintetico");
    expect(r.emailsEnviados).toBe(1); expect(mocks.enviar).toHaveBeenCalledTimes(1);
    const args = mocks.enviar.mock.calls[0]![0];
    expect(args.html).toContain("cadencia-descadastro/"); expect(args.html).not.toContain("<img");
    expect(b.inscricao.emails_enviados).toBe(1); expect(b.inscricao.status).toBe("concluida"); expect(b.inscricao.envio_pendente_passo_id).toBeNull();
  });
  it("email includes one-click unsubscribe (RFC 8058) for the reserved recipient and uses the reserved address", async () => {
    const b = workbench(); await processarCadencias(b.admin, now, "request-sintetico");
    const { headers } = mocks.enviar.mock.calls[0]![0] as { headers: Record<string, string> };
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const url = headers["List-Unsubscribe"]!.match(/^<(https:\/\/cadencias\.test\/api\/v1\/webhooks\/cadencia-descadastro\/([^>]+))>$/);
    expect(url).not.toBeNull();
    expect(verifyCadenciaLink(url![2]!, "descadastro")).toEqual({ destinatario_id: RECIPIENT });
    expect(mocks.enviar.mock.calls[0]![0].to).toBe("reservado@synthetic.test");
  });
  it("authorization includes a pixel and two distinct tokens", async () => {
    const b = workbench({ consentimento: true }); await processarCadencias(b.admin, now, "request-sintetico");
    const html: string = mocks.enviar.mock.calls[0]![0].html;
    const pixel = html.match(/cadencia-pixel\/([^\"]+)/)?.[1]; const output = html.match(/cadencia-descadastro\/([^\"]+)/)?.[1];
    expect(pixel).toBeTruthy(); expect(output).toBeTruthy(); expect(pixel).not.toBe(output);
  });
  it("automatic tasks sign activity as system even without an enrolling user", async () => {
    const b = workbench({ passos: [{ id: "tarefa-1", tipo: "tarefa", titulo: "Ligar para {{primeiro_nome}}", prazoDias: 1 }, email] });
    await processarCadencias(b.admin, now, "request-sintetico");
    expect(b.tarefas).toHaveLength(1); expect(b.tarefas[0]!.created_by).toBeNull(); expect(b.tarefas[0]!.title).toBe("Ligar para Pessoa");
    expect(mocks.atividade).toHaveBeenCalledWith(portaDaAplicacao(), expect.objectContaining({ actor: { type: "webhook_source", id: "cadencias" } }));
    expect(b.inscricao.passo_atual_id).toBe("email-1");
  });
  it("uncertain local result after confirmed sending does not resend next tick", async () => {
    const b = workbench({ falhaAoAvancar: true });
    await processarCadencias(b.admin, now, "request-sintetico");
    expect(b.inscricao.envio_pendente_passo_id).toBe("email-1");
    await processarCadencias(b.admin, new Date(now.getTime() + 60 * 60 * 1000), "request-sintetico");
    expect(mocks.enviar).toHaveBeenCalledTimes(1); expect(b.inscricao.status).toBe("parada"); expect(b.inscricao.ultimo_erro).toBe("cadencia_delivery_unconfirmed");
  });
});
