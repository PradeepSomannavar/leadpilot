import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { PROVIDERS_DE_MENSAGEM, PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";

import { openSharedContactConversation } from "./open-shared-contact-conversation";

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "99999999-9999-4999-8999-999999999999";
const CONTATO = "22222222-2222-4222-8222-222222222222";
const CONVERSA = "33333333-3333-4333-8333-333333333333";
const TELEFONE = "5532999990000";

/** As capacidades, e não os fornecedores: uma sessão disca, a outra não. */
const PROVIDER_QUE_DISCA = PROVIDERS_DE_TELEFONE[0];
const PROVIDER_SOCIAL = PROVIDERS_DE_MENSAGEM.find(
  (p) => !(PROVIDERS_DE_TELEFONE as readonly string[]).includes(p),
)!;

type Linha = Record<string, unknown>;

const ID_WHATSAPP = "sessao-whatsapp";
const ID_INSTAGRAM = "sessao-instagram";

const WHATSAPP: Linha = {
  id: ID_WHATSAPP,
  organization_id: ORG,
  provider: PROVIDER_QUE_DISCA,
  phone_number: "+5532999990000",
  status: "WORKING",
  metadata: null,
  archived_at: null,
  created_at: "2026-06-01T00:00:00Z",
};

/** A social é MAIS ANTIGA: por ordem de criação ela é quem ganha. */
const INSTAGRAM: Linha = {
  id: ID_INSTAGRAM,
  organization_id: ORG,
  provider: PROVIDER_SOCIAL,
  phone_number: null,
  status: "WORKING",
  metadata: null,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

function bancoDeMentira(sessoes: Linha[]) {
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const leituras: string[] = [];

  function tabela(nome: string): Linha[] {
    if (nome === "channel_sessions") return sessoes;
    if (nome === "contacts") return [{ id: CONTATO, organization_id: ORG, is_personal: false }];
    return [];
  }

  const from = (nome: string) => {
    leituras.push(nome);
    let atual = [...tabela(nome)];
    let teto: number | null = null;
    const cadeia = {
      select: () => cadeia,
      order: (coluna: string) => {
        atual = [...atual].sort((a, b) =>
          String(a[coluna] ?? "").localeCompare(String(b[coluna] ?? "")),
        );
        return cadeia;
      },
      eq: (c: string, v: unknown) => {
        atual = atual.filter((l) => l[c] === v);
        return cadeia;
      },
      is: (c: string, v: unknown) => {
        atual = atual.filter((l) => (l[c] ?? null) === v);
        return cadeia;
      },
      in: (c: string, vs: unknown[]) => {
        atual = atual.filter((l) => vs.includes(l[c]));
        return cadeia;
      },
      limit: (n: number) => {
        teto = n;
        return cadeia;
      },
      maybeSingle: async () => ({ data: (teto === null ? atual : atual.slice(0, teto))[0] ?? null, error: null }),
      then: (ok: (r: { data: Linha[]; error: null }) => unknown) =>
        ok({ data: teto === null ? atual : atual.slice(0, teto), error: null }),
    };
    return cadeia;
  };

  const rpc = async (nome: string, args: Record<string, unknown> = {}) => {
    rpcs.push({ nome, args });
    return {
      data: {
        organization_id: ORG,
        contact_id: CONTATO,
        conversation_id: CONVERSA,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
        status: "open",
        demanda_fechada_em: null,
      },
      error: null,
    };
  };

  return { db: { from, rpc } as unknown as SupabaseClient, rpcs, leituras };
}

/** O `p_session` que a função entregou ao `fn_service_begin`. */
function sessaoDoBegin(rpcs: Array<{ nome: string; args: Record<string, unknown> }>): unknown {
  return rpcs.find((r) => r.nome === "fn_service_begin")?.args.p_session;
}

describe("abrir conversa: o canal é o que a tela escolheu, e só se ele serve (#3483)", () => {
  it("controle positivo: o canal ESCOLHIDO e conectado é o que abre a conversa", async () => {
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, WHATSAPP]);

    const res = await openSharedContactConversation(db, ORG, {
      contact_id: CONTATO,
      phone_number: TELEFONE,
      channel_session_id: ID_WHATSAPP,
    });

    expect(res).toEqual({ conversation_id: CONVERSA, contact_id: CONTATO });
    expect(sessaoDoBegin(rpcs)).toBe(ID_WHATSAPP);
  });

  it("canal DESLIGADO pelo operador é recusado ANTES de criar a conversa", async () => {
    const desligado = { ...WHATSAPP, metadata: { disabled: true } };
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, desligado]);

    await expect(
      openSharedContactConversation(db, ORG, {
        contact_id: CONTATO,
        phone_number: TELEFONE,
        channel_session_id: ID_WHATSAPP,
      }),
    ).rejects.toThrow("session_unavailable");

    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(0);
  });

  it("canal INATIVO escolhido é recusado ANTES de criar a conversa", async () => {
    const parado = { ...WHATSAPP, status: "STOPPED" };
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, parado]);

    await expect(
      openSharedContactConversation(db, ORG, {
        contact_id: CONTATO,
        phone_number: TELEFONE,
        channel_session_id: ID_WHATSAPP,
      }),
    ).rejects.toThrow("session_unavailable");

    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(0);
  });

  it("sessão de OUTRA organização continua respondendo 'não encontrada'", async () => {
    const daOutra = { ...WHATSAPP, id: "sessao-da-outra", organization_id: OUTRA_ORG };
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, daOutra]);

    await expect(
      openSharedContactConversation(db, ORG, {
        contact_id: CONTATO,
        channel_session_id: daOutra.id as string,
      }),
    ).rejects.toThrow("session_not_found");

    expect(rpcs).toHaveLength(0);
  });

  it("sem canal escolhido, contato COM telefone abre no canal que disca o número", async () => {
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, WHATSAPP]);

    await openSharedContactConversation(db, ORG, {
      contact_id: CONTATO,
      phone_number: TELEFONE,
    });

    expect(sessaoDoBegin(rpcs)).toBe(ID_WHATSAPP);
  });

  it("sem canal escolhido, o DESLIGADO mais antigo é pulado: a conversa abre no próximo que envia (#4092)", async () => {
    const desligado = { ...WHATSAPP, id: "sessao-desligada", created_at: "2025-01-01T00:00:00Z", metadata: { disabled: true } };
    const { db, rpcs } = bancoDeMentira([desligado, INSTAGRAM, WHATSAPP]);

    await openSharedContactConversation(db, ORG, {
      contact_id: CONTATO,
      phone_number: TELEFONE,
    });

    expect(sessaoDoBegin(rpcs)).toBe(ID_WHATSAPP);
  });

  it("sem canal escolhido e TODOS desligados: a recusa continua a de antes (409, não 404)", async () => {
    const desligadoA = { ...WHATSAPP, id: "sessao-desligada", metadata: { disabled: true } };
    const desligadoB = { ...INSTAGRAM, id: "social-desligada", metadata: { disabled: true } };
    const { db, rpcs } = bancoDeMentira([desligadoA, desligadoB]);

    await expect(
      openSharedContactConversation(db, ORG, { contact_id: CONTATO, phone_number: TELEFONE }),
    ).rejects.toThrow("session_unavailable");

    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(0);
  });

  it("abrir de novo o MESMO contato no MESMO canal devolve a conversa existente", async () => {
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, WHATSAPP]);

    const primeira = await openSharedContactConversation(db, ORG, {
      contact_id: CONTATO,
      phone_number: TELEFONE,
      channel_session_id: ID_WHATSAPP,
    });
    const segunda = await openSharedContactConversation(db, ORG, {
      contact_id: CONTATO,
      phone_number: TELEFONE,
      channel_session_id: ID_WHATSAPP,
    });

    expect(segunda).toEqual(primeira);
    expect(rpcs.filter((r) => r.nome === "fn_service_begin")).toHaveLength(2);
    // O mesmo par contato+sessão nas duas vezes: quem deduplica é o banco, e
    // recebe sempre a mesma chave — nunca uma segunda thread.
    expect(rpcs.filter((r) => r.nome === "fn_service_begin").map((r) => [r.args.p_contact, r.args.p_session]))
      .toEqual([
        [CONTATO, ID_WHATSAPP],
        [CONTATO, ID_WHATSAPP],
      ]);
  });

  it("sem canal escolhido e sem telefone no pedido, a escolha continua a de sempre", async () => {
    const { db, rpcs } = bancoDeMentira([INSTAGRAM, WHATSAPP]);

    await openSharedContactConversation(db, ORG, { contact_id: CONTATO });

    expect(sessaoDoBegin(rpcs)).toBe(ID_INSTAGRAM);
  });
});
