import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));

import {
  alterarAgendamentoHandler,
  cancelarAgendamentoHandler,
} from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const DONO = "00000000-0000-4000-8000-0000000000aa";
const OUTRO = "00000000-0000-4000-8000-0000000000bb";
const COMPROMISSO = "00000000-0000-4000-8000-0000000000cc";

const linhaDoCompromisso = (owner: string | null) => ({
  id: COMPROMISSO,
  revision: 3,
  owner_user_id: owner,
  // Sem contato de propósito: o caminho do LACOTE (timeline do lead, automação
  // por negócio) fica de fora, e o que o teste mede é a decisão e a escrita.
  contact_id: null,
  event_type_id: null,
  status: "confirmed",
  time_zone: "America/Sao_Paulo",
});

function sbDeTeste(linha: Record<string, unknown>, opcaoLigada: boolean | null, chamadas: string[]) {
  const api = {
    from(tabela: string) {
      chamadas.push(`from:${tabela}`);
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({
          data: tabela === "calendar_appointments" ? linha : { name: "Consultation" },
          error: null,
        }),
        single: async () => ({ data: linha, error: null }),
        insert: () => q,
        update: () => q,
        delete: () => q,
      };
      return q;
    },
    async rpc(nome: string, args: { p_patch?: { status?: string } }) {
      chamadas.push(`rpc:${nome}`);
      if (nome === "fn_colegas_podem_mexer_na_agenda") return { data: opcaoLigada, error: null };
      if (nome === "fn_appointment_change") {
        return { data: { ...linha, status: args?.p_patch?.status ?? linha.status }, error: null };
      }
      return { data: null, error: null };
    },
  };
  return api as unknown as SupabaseClient;
}

const ctxDe = (papel: string, quem = DONO): HandlerCtx =>
  ({
    organization_id: ORG,
    requestId: "req-978",
    actor: { type: "user", id: quem, role: papel },
  }) as unknown as HandlerCtx;

const ctxDaIA = (): HandlerCtx =>
  ({
    organization_id: ORG,
    requestId: "req-978",
    actor: { type: "ai_agent", id: "run-1", role: "agent" },
  }) as unknown as HandlerCtx;

const cancelamento = { id: COMPROMISSO, revision: 3, reason: "cliente desmarcou" };

beforeEach(() => {
  vi.resetAllMocks();
});

it("Atendente no compromisso de um colega, opção desligada: recusa SEM escrita", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(DONO), false, chamadas);

  await expect(cancelarAgendamentoHandler(sb, ctxDe("agent", OUTRO), cancelamento)).rejects.toMatchObject(
    { status: 403, code: "appointment_do_colega" },
  );

  // A prova que importa: nada foi escrito e nada foi auditado.
  expect(chamadas).not.toContain("rpc:fn_appointment_change");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("Atendente no PRÓPRIO compromisso, opção desligada: cancela", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(DONO), false, chamadas);

  const salvo = await cancelarAgendamentoHandler(sb, ctxDe("agent", DONO), cancelamento);

  expect(salvo).toMatchObject({ id: COMPROMISSO, status: "cancelled" });
  expect(chamadas).toContain("rpc:fn_appointment_change");
  // O PRÓPRIO compromisso não consulta a opção: o dono é quem pede, e a opção só
  // é lida onde ela pode recortar — no compromisso de TERCEIRO (o caso anterior).
  expect(chamadas).not.toContain("rpc:fn_colegas_podem_mexer_na_agenda");
});

it("Gerente no compromisso de um colega, opção desligada: cancela", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(DONO), false, chamadas);

  const salvo = await cancelarAgendamentoHandler(sb, ctxDe("manager", OUTRO), cancelamento);

  expect(salvo).toMatchObject({ status: "cancelled" });
  expect(chamadas).toContain("rpc:fn_appointment_change");
});

it("Administrador no compromisso de um colega, opção desligada: cancela", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(DONO), false, chamadas);

  const salvo = await cancelarAgendamentoHandler(sb, ctxDe("admin", OUTRO), cancelamento);

  expect(salvo).toMatchObject({ status: "cancelled" });
  expect(chamadas).toContain("rpc:fn_appointment_change");
});

it("Atendente no compromisso de um colega, opção LIGADA: cancela como sempre", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(DONO), true, chamadas);

  const salvo = await cancelarAgendamentoHandler(sb, ctxDe("agent", OUTRO), cancelamento);

  expect(salvo).toMatchObject({ status: "cancelled" });
  expect(chamadas).toContain("rpc:fn_appointment_change");
});

it("Compromisso SEM dono, opção desligada: o Atendente não mexe, o Gerente sim", async () => {
  const chamadasDoAgente: string[] = [];
  await expect(
    cancelarAgendamentoHandler(
      sbDeTeste(linhaDoCompromisso(null), false, chamadasDoAgente),
      ctxDe("agent", OUTRO),
      cancelamento,
    ),
  ).rejects.toMatchObject({ status: 403, code: "appointment_do_colega" });
  expect(chamadasDoAgente).not.toContain("rpc:fn_appointment_change");

  const chamadasDoGerente: string[] = [];
  await expect(
    cancelarAgendamentoHandler(
      sbDeTeste(linhaDoCompromisso(null), false, chamadasDoGerente),
      ctxDe("manager", OUTRO),
      cancelamento,
    ),
  ).resolves.toMatchObject({ status: "cancelled" });
});

it("IA no compromisso de um colega, opção desligada: passa (não é um atendente)", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(DONO), false, chamadas);

  const salvo = await cancelarAgendamentoHandler(sb, ctxDaIA(), cancelamento);

  expect(salvo).toMatchObject({ status: "cancelled" });
  expect(chamadas).toContain("rpc:fn_appointment_change");
});

const NOVO_INICIO = "2026-09-21T13:00:00.000Z";

it("Atendente REMARCANDO o compromisso de um colega, opção desligada: recusa SEM escrita", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(OUTRO), false, chamadas);

  await expect(
    alterarAgendamentoHandler(sb, ctxDe("agent", DONO), {
      id: COMPROMISSO,
      revision: 3,
      starts_at: NOVO_INICIO,
    }),
  ).rejects.toMatchObject({ status: 403, code: "appointment_do_colega" });

  expect(chamadas).not.toContain("rpc:fn_appointment_change");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("Atendente no compromisso de um colega, opção LIGADA: altera como sempre", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(OUTRO), true, chamadas);

  const salvo = await alterarAgendamentoHandler(sb, ctxDe("agent", DONO), {
    id: COMPROMISSO,
    revision: 3,
    notes: "anotar o portão de entrada",
  });

  expect(salvo).toBeTruthy();
  expect(chamadas).toContain("rpc:fn_appointment_change");
});

it("Gerente alterando o compromisso de um colega, opção desligada: passa", async () => {
  const chamadas: string[] = [];
  const sb = sbDeTeste(linhaDoCompromisso(OUTRO), false, chamadas);

  const salvo = await alterarAgendamentoHandler(sb, ctxDe("manager", DONO), {
    id: COMPROMISSO,
    revision: 3,
    notes: "encaixe combinado por telefone",
  });

  expect(salvo).toBeTruthy();
  expect(chamadas).toContain("rpc:fn_appointment_change");
});
