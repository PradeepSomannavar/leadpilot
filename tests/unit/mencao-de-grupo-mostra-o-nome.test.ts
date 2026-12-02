// @vitest-environment node
import { describe, expect, it } from "vitest";

import { criarIngestDeGrupoDb, gravarMensagemDeGrupo } from "@/lib/grupos/ingest";
import {
  lerMencoesDeGrupo,
  textoComMencoesResolvidas,
} from "@/lib/messaging/mencoes-de-grupo";
import { mencoesDoGrupo } from "@/lib/waha/ingest";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const GROUP = "5511999990000-1600000000@g.us";


const LID_KNOWN = "75235009282237";
const LID_UNKNOWN = "99887766554433";

type Contact = {
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
  wa_lid: string | null;
};

function databaseFalse(contacts: Contact[]) {
  const inserted: Record<string, unknown>[] = [];
  const previews: string[] = [];

  function from(table: string) {
    let columnFilter: keyof Contact | null = null;
    let valuesDoFilter: string[] = [];
    const b: Record<string, unknown> = {};

    const returns = () => b;
    b.select = returns;
    b.eq = returns;
    b.is = returns;
    b.order = returns;
    b.update = returns;
    b.upsert = async () => ({ data: null, error: null });
    b.in = (column: string, values: string[]) => {
      columnFilter = column as keyof Contact;
      valuesDoFilter = values;
      return b;
    };
    b.limit = async () => {
      if (table !== "contacts") return { data: [], error: null };
      const data = columnFilter
        ? contacts.filter((c) => {
            const value = c[columnFilter!];
            return value !== null && valuesDoFilter.includes(value);
          })
        : [];
      return { data: data, error: null };
    };
    b.maybeSingle = async () => ({
      data:
        table === "channel_session_groups"
          ? { id: "g1", subject: "Grupo Exemplo", contact_id: "contato-g", conversation_id: "conversa-g", ia_responde: false }
          : table === "messages"
            ? { id: "m1" }
            : null,
      error: null,
    });
    b.insert = (row: Record<string, unknown>) => {
      inserted.push(row);
      return b;
    };
    return b;
  }

  const admin = {
    from,
    rpc: async (name: string, args?: Record<string, unknown>) => {

      if (name === "fn_mark_conversation_message" && typeof args?.p_preview === "string") {
        previews.push(args.p_preview);
      }
      return { data: null, error: null };
    },
  };

  return { admin, inseridos: inserted, previews };
}


function payloadWithMentions(lids: string[]): Parameters<typeof mencoesDoGrupo>[0] {
  return {
    id: "false_5511999990000-1600000000@g.us_ABC",
    from: GROUP,
    type: "chat",
    body: "Hi!",
    _data: {
      message: {
        extendedTextMessage: {
          text: "Hi!",
          contextInfo: { mentionedJid: lids.map((lid) => `${lid}@lid`) },
        },
      },
    },
  } as never;
}


async function ingerir(contacts: Contact[], body: string, jids: string[]) {
  const { admin, inseridos: inserted, previews } = databaseFalse(contacts);
  const db = criarIngestDeGrupoDb(admin as never);
  const mentions = mencoesDoGrupo(payloadWithMentions(jids));

  const outcome = await gravarMensagemDeGrupo(db, {
    organizationId: ORG,
    channelSessionId: SESS,
    groupChatId: GROUP,
    direction: "inbound",
    externalId: "ext-1",
    type: "text",
    body,
    mediaUrl: null,
    mediaMime: null,
    sentAt: "2026-09-23T12:00:00.000Z",
    remetente: { name: "João do Grupo", phone: null, lid: "11111111111111" },
    rawType: "chat",
    mencoes: mentions,
  });

  const row = inserted[0]!;
  return {
    desfecho: outcome,
    linha: row,
    mencoes: mentions,
    inseridos: inserted,
    previews,
    exibido: textoComMencoesResolvidas(
      row.body as string,
      lerMencoesDeGrupo(row.metadata),
    ),
  };
}

describe("group mention — LID becomes NAME when the contact is in the collection", () => {
  it("bubble text and list preview show @Maria Example", async () => {
    const r = await ingerir(
      [{ name: "Maria Exemplo", display_name: null, phone_number: "+5511988887777", wa_lid: LID_KNOWN }],
      `Bom dia @${LID_KNOWN}, pode confirmar?`,
      [LID_KNOWN],
    );

    expect(r.desfecho).toBe("gravada");


    expect(r.linha.body).toBe(`Bom dia @${LID_KNOWN}, pode confirmar?`);

    expect((r.linha.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: LID_KNOWN, phone: null, name: "Maria Exemplo" },
    ]);

    expect(r.exibido).toBe("Bom dia @Maria Exemplo, pode confirmar?");

    expect(r.previews.at(-1)).toBe("Bom dia @Maria Exemplo, pode confirmar?");
  });

  it("the name comes from the COLLECTION via `wa_lid` — contact with another LID does not resolve", async () => {


    const r = await ingerir(
      [{ name: "Outra Pessoa", display_name: null, phone_number: "+5511977776666", wa_lid: "12345678901234" }],
      `Oi @${LID_KNOWN}`,
      [LID_KNOWN],
    );
    expect((r.linha.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: LID_KNOWN, phone: null, name: null },
    ]);
    expect(r.exibido).toBe(`Oi @${LID_KNOWN}`);
  });
});

describe("group mention — unknown LID REMAINS LID", () => {
  it("don't invent a name and don't delete the mention: the text comes out identical", async () => {
    const body = `Fala @${LID_UNKNOWN}, tudo certo?`;
    const r = await ingerir(
      [{ name: "Maria Exemplo", display_name: null, phone_number: "+5511988887777", wa_lid: LID_KNOWN }],
      body,
      [LID_UNKNOWN],
    );

    expect(r.desfecho).toBe("gravada");

    expect((r.linha.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: LID_UNKNOWN, phone: null, name: null },
    ]);

    expect(r.exibido).toBe(body);
    expect(r.previews.at(-1)).toBe(body);
  });

  it("empty collection and non-collection give the same outcome — the LID becomes", async () => {
    const body = `Oi @${LID_UNKNOWN}`;
    const r = await ingerir([], body, [LID_UNKNOWN]);
    expect(r.exibido).toBe(body);
    expect((r.linha.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: LID_UNKNOWN, phone: null, name: null },
    ]);
  });
});
