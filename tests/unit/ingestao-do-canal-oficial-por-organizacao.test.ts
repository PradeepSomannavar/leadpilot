import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { ingestMetaInbound } from "@/lib/channels/meta/ingest";
import type { InboundMessageEvent } from "@/lib/channels/meta/webhook";

const EVENTO: InboundMessageEvent = {
  kind: "inbound_message",
  wabaId: "waba-1",
  phoneNumberId: "111",
  externalId: "wamid.TESTE236",
  from: "5531998966398",
  profileName: "Client",
  sentAt: new Date("2026-08-20T12:00:00.000Z"),
  type: "text",
  text: "oi",
  // Obrigatório no tipo, e não opcional: `null` é o estado normal de mensagem
  // de texto. Deixá-lo de fora fazia o typecheck reprovar (TS2741).
  media: null,
};

interface Consulta {
  tabela: string;
  filtros: Record<string, unknown>;
}

type Resposta = { data: unknown; error: { code: string; message: string } | null };

function adminFalso(responder: (filtros: Record<string, unknown>) => Resposta) {
  const consultas: Consulta[] = [];
  const from = (tabela: string) => {
    const filtros: Record<string, unknown> = {};
    const alvo: Record<string, unknown> = {
      select: () => alvo,
      eq: (coluna: string, valor: unknown) => {
        filtros[coluna] = valor;
        return alvo;
      },
      is: (coluna: string, valor: unknown) => {
        filtros[coluna] = valor;
        return alvo;
      },
      in: (coluna: string, valor: unknown) => {
        filtros[coluna] = valor;
        return alvo;
      },
      limit: () => alvo,
      insert: () => alvo,
      maybeSingle: async () => {
        consultas.push({ tabela, filtros });
        return responder(filtros);
      },
    };
    return alvo;
  };
  return {
    consultas,
    client: { from, rpc: async () => ({ data: null, error: null }) } as unknown as SupabaseClient,
  };
}

const VAZIO: Resposta = { data: null, error: null };

const ORG_DO_TOKEN = "11111111-0000-4000-8000-000000000001";

describe("ingestão do canal oficial — a organização vem do token", () => {
  it("procura a sessão pela ORGANIZAÇÃO e pelo número, e só entre as ativas", () => {
    const { client, consultas } = adminFalso(() => VAZIO);
    return ingestMetaInbound(client, EVENTO, { organizationId: ORG_DO_TOKEN }).then(() => {
      expect(consultas[0]?.tabela).toBe("channel_sessions");
      expect(consultas[0]?.filtros).toEqual({
        organization_id: ORG_DO_TOKEN,
        meta_phone_number_id: "111",
        archived_at: null,
      });
    });
  });

  it("número que a organização não administra é no_session — e nada é gravado", async () => {
    const { client, consultas } = adminFalso(() => VAZIO);
    const r = await ingestMetaInbound(client, EVENTO, { organizationId: ORG_DO_TOKEN });
    expect(r).toEqual({ status: "no_session" });
    // Uma consulta só: a de sessão. Não chegou a tocar contato nem mensagem.
    expect(consultas.map((c) => c.tabela)).toEqual(["channel_sessions"]);
  });

  it("consulta que FALHA vira `failed` com o motivo, nunca `no_session`", async () => {
    const { client, consultas } = adminFalso(() => ({
      data: null,
      error: { code: "PGRST116", message: "Results contain 2 rows, ... requires 1 row" },
    }));
    const r = await ingestMetaInbound(client, EVENTO, { organizationId: ORG_DO_TOKEN });
    expect(r.status).toBe("failed");
    expect(r.status === "failed" && r.reason).toContain("PGRST116");
    expect(consultas.map((c) => c.tabela)).toEqual(["channel_sessions"]);
  });

  it("42703 (clone sem a migration 0106) NÃO é falha: repete sem o recorte", async () => {
    const { client, consultas } = adminFalso((filtros) =>
      "archived_at" in filtros
        ? {
            data: null,
            error: {
              code: "42703",
              message: "column channel_sessions_1.archived_at does not exist",
            },
          }
        : VAZIO,
    );
    const r = await ingestMetaInbound(client, EVENTO, { organizationId: ORG_DO_TOKEN });
    expect(r).toEqual({ status: "no_session" });
    expect(consultas).toHaveLength(2);
    expect(consultas[1]?.filtros).toEqual({
      organization_id: ORG_DO_TOKEN,
      meta_phone_number_id: "111",
    });
  });
});
