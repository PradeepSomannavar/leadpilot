import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: async () => undefined,
}));
vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefone: async () => null,
}));

import { nomeOriginalDoDocumento } from "@/components/inbox/media/media-utils";
import { ingestMetaEcho, ingestMetaInbound } from "@/lib/channels/meta/ingest";
import { parseMetaWebhook, type InboundMessageEvent, type OutboundEchoEvent } from "@/lib/channels/meta/webhook";
import { conferirContratoWaha, lerRoteamentoWaha } from "@/lib/waha/envelope";
import { dispatchWahaEvent } from "@/lib/waha/ingest";

type Row = Record<string, unknown>;

interface Duplo {
  admin: unknown;
  inseridas: Row[];
}


function chain(): Record<string, unknown> {
  const q: Record<string, unknown> = {
    select: () => q,
    update: () => q,
    upsert: () => q,
    delete: () => q,
    eq: () => q,
    neq: () => q,
    in: () => q,
    is: () => q,
    gte: () => q,
    lte: () => q,
    ilike: () => q,
    or: () => q,
    order: () => q,
    limit: () => q,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),

    then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, ko),
  };
  return q;
}

function adminFalse(): Duplo {
  const inseridas: Row[] = [];

  const from = (table: string) => {
    if (table !== "messages") return chain();
    return {
      ...chain(),
      insert: (row: Row) => {
        inseridas.push(row);
        return {
          select: () => ({
            maybeSingle: async () => ({ data: { id: `msg-${inseridas.length}` }, error: null }),
          }),
        };
      },
    };
  };

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
    if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
    return { data: null, error: null };
  };

  return { admin: { from, rpc }, inseridas };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };

function hireWaha(corp: unknown) {
  const stage1 = lerRoteamentoWaha(JSON.stringify(corp));
  if (!stage1.ok) throw new Error(`estágio 1 recusou: ${stage1.motivo}`);
  const contract = conferirContratoWaha(stage1.envelope);
  if (!contract.ok) {
    throw new Error(`contrato recusou: ${contract.motivo} (${contract.campos.join(", ")})`);
  }
  return contract.envelope;
}

async function ingerirWaha(corp: unknown): Promise<{ linha: Row; contrato: ReturnType<typeof hireWaha> }> {
  const contract = hireWaha(corp);
  const { admin, inseridas } = adminFalse();
  await dispatchWahaEvent(admin as never, SESSION as never, contract, "req-teste");
  expect(inseridas, "nenhuma linha em messages — o caso não mediria a gravação").toHaveLength(1);
  return { linha: inseridas[0]!, contrato: contract };
}


function bodyWaha(media: Record<string, unknown> | null, fieldsExtras: Record<string, unknown> = {}) {
  return {
    event: "message.any",
    session: "default",
    payload: {
      id: "false_5511999887766@c.us_3A60443E83484256AF03",
      from: "5511999887766@c.us",
      fromMe: false,
      body: "Segue o relatório",
      type: "document",
      hasMedia: true,
      timestamp: 1_760_000_000,
      ...(media ? { media: media } : {}),
      _data: { pushName: "Client", message: { documentMessage: {}, messageContextInfo: {} } },
      ...fieldsExtras,
    },
  };
}

function envelopeGoal(messages: unknown[], field = "messages") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: field,
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "5511300000000", phone_number_id: "phone-1" },
              contacts: [{ profile: { name: "Client" }, wa_id: "553198966398" }],
              ...(field === "messages" ? { messages: messages } : { message_echoes: messages }),
            },
          },
        ],
      },
    ],
  };
}

const DOCUMENT_GOAL = {
  from: "553198966398",
  id: "wamid.HBgMNTUzMTk4OTY2Mzk4FQIAEhgUM0I2MkZBNDk5ODZGQTU1MTI4N0MA",
  timestamp: "1785342036",
  type: "document",
  document: {
    mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    sha256: "3qW+BNhh4gGp+8LFF/lrcbh5rC7lJArnUz40BprvFQg=",
    id: "2135061100747403",
    url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1&ext=1785342337",
    filename: "Relatorio Mensal.xlsx",
  },
};

function eventsInbound(message: unknown): InboundMessageEvent {
  const event = parseMetaWebhook(envelopeGoal([message]) as never).find(
    (e) => e.kind === "inbound_message",
  );
  expect(event, "o parser não devolveu a mensagem recebida").toBeDefined();
  return event as InboundMessageEvent;
}

async function ingerirGoalInbound(message: unknown): Promise<Row> {
  const { admin, inseridas } = adminFalse();
  const outcome = await ingestMetaInbound(admin as never, eventsInbound(message), {
    organizationId: "org-1",
    channelSessionId: "sessao-1",
  });
  expect(outcome.status, `a ingestão não gravou: ${JSON.stringify(outcome)}`).toBe("ingested");
  expect(inseridas).toHaveLength(1);
  return inseridas[0]!;
}

async function ingerirGoalEcho(echo: unknown): Promise<Row> {
  const event = parseMetaWebhook(envelopeGoal([echo], "smb_message_echoes") as never).find(
    (e) => e.kind === "outbound_echo",
  ) as OutboundEchoEvent;
  expect(event, "o parser não devolveu o eco").toBeDefined();
  const { admin, inseridas } = adminFalse();
  const outcome = await ingestMetaEcho(admin as never, event, {
    organizationId: "org-1",
    channelSessionId: "sessao-1",
  });
  expect(outcome.status, `a ingestão do eco não gravou: ${JSON.stringify(outcome)}`).toBe("ingested");
  expect(inseridas).toHaveLength(1);
  return inseridas[0]!;
}

describe("WAHA: input passes name through schema and writes metadata.media_filename", () => {
  it("document with name → the contract preserves the field And the line is born with the key", async () => {
    const { linha: row, contrato: contract } = await ingerirWaha(
      bodyWaha({ url: "http://localhost:3000/api/files/default/ABC.xls", mimetype: "application/vnd.ms-excel", filename: "Relatorio Mensal.xlsx" }),
    );


    expect(contract.payload?.media?.filename).toBe("Relatorio Mensal.xlsx");

    expect(row.metadata).toMatchObject({ media_filename: "Relatorio Mensal.xlsx" });

    expect(nomeOriginalDoDocumento(row.metadata)).toBe("Relatorio Mensal.xlsx");
  });

  it("document WITHOUT the field (NOWEB sends filename: null) → the key is not created", async () => {
    const { linha: row } = await ingerirWaha(
      bodyWaha({ url: "http://localhost:3000/api/files/default/ABC.pdf", mimetype: "application/pdf", filename: null }),
    );

    expect(row.metadata).not.toHaveProperty("media_filename");
  });

  it("blank name does not become a key — recording is by value, not by presence", async () => {
    const { linha: row } = await ingerirWaha(
      bodyWaha({ url: "http://localhost:3000/api/files/default/ABC.pdf", mimetype: "application/pdf", filename: "   " }),
    );

    expect(row.metadata).not.toHaveProperty("media_filename");
  });
});

describe("Meta: Media parser and ingestion write metadata.media_filename", () => {
  it("document received → event with name and line with key", async () => {
    const event = eventsInbound(DOCUMENT_GOAL);
    expect(event.media).toMatchObject({ filename: "Relatorio Mensal.xlsx" });

    const row = await ingerirGoalInbound(DOCUMENT_GOAL);
    expect(row.metadata).toMatchObject({
      meta_media_id: "2135061100747403",
      media_filename: "Relatorio Mensal.xlsx",
    });
    expect(nomeOriginalDoDocumento(row.metadata)).toBe("Relatorio Mensal.xlsx");
  });

  it("image without `filename` in Cloud API → the key is not created", async () => {
    const row = await ingerirGoalInbound({
      from: "553198966398",
      id: "wamid.HBgMNTUzMTk4OTY2Mzk4FQIAEhgUM0I2MkZBNDk5",
      timestamp: "1785342036",
      type: "image",
      image: { mime_type: "image/jpeg", sha256: "abc=", id: "2135061100747499", url: "https://lookaside.fbsbx.com/x?ext=1" },
    });

    expect(row.metadata).not.toHaveProperty("media_filename");
  });

  it("app echo with document → the second INSERT from Meta also records", async () => {
    const echo = {
      to: "553198966398",
      id: "wamid.ECO2619",
      timestamp: "1790000000",
      type: "document",
      document: {
        mime_type: "application/pdf",
        sha256: "abc=",
        id: "2135061100747500",
        url: "https://lookaside.fbsbx.com/y?ext=1",
        filename: "Contrato assinado.pdf",
      },
    };

    const row = await ingerirGoalEcho(echo);
    expect(row.metadata).toMatchObject({ from_business_app: true, media_filename: "Contrato assinado.pdf" });
    expect(nomeOriginalDoDocumento(row.metadata)).toBe("Contrato assinado.pdf");
  });
});

describe("the name is cleaned of invisible characters and limited in size, when inputting and when reading", () => {

  const DIRECTION = String.fromCharCode(0x202e);
  const ISOLATION = String.fromCharCode(0x2066);
  const BRAND = String.fromCharCode(0x200f);
  const CONTROL = String.fromCharCode(0x07) + String.fromCharCode(0x0a) + String.fromCharCode(0x7f);

  it("WAHA: Text direction and control exit before recording", async () => {
    const { linha: row } = await ingerirWaha(
      bodyWaha({
        url: "http://localhost:3000/api/files/default/ABC.pdf",
        mimetype: "application/pdf",
        filename: `Relatorio${DIRECTION}${CONTROL}${ISOLATION} Final${BRAND}.pdf`,
      }),
    );

    expect(row.metadata).toMatchObject({ media_filename: "Relatorio Final.pdf" });
  });

  it("Meta: Text direction and control exit before recording", async () => {
    const row = await ingerirGoalInbound({
      ...DOCUMENT_GOAL,
      document: { ...DOCUMENT_GOAL.document, filename: `${DIRECTION}Planilha${CONTROL}.xlsx` },
    });

    expect(row.metadata).toMatchObject({ media_filename: "Planilha.xlsx" });
  });

  it("name made only of invisibles does not become a key", async () => {
    const { linha: row } = await ingerirWaha(
      bodyWaha({
        url: "http://localhost:3000/api/files/default/ABC.pdf",
        mimetype: "application/pdf",
        filename: `${DIRECTION}${CONTROL}${BRAND}`,
      }),
    );

    expect(row.metadata).not.toHaveProperty("media_filename");
  });

  it("long name is cut to 255 characters", async () => {
    const { linha: row } = await ingerirWaha(
      bodyWaha({
        url: "http://localhost:3000/api/files/default/ABC.pdf",
        mimetype: "application/pdf",
        filename: `${"a".repeat(400)}.pdf`,
      }),
    );

    expect(String((row.metadata as Row).media_filename)).toHaveLength(255);
  });

  it("reading the card also clears what was already recorded", () => {
    expect(nomeOriginalDoDocumento({ media_filename: `Nota${DIRECTION}${CONTROL}.pdf` })).toBe("Nota.pdf");
  });
});
