import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";

interface Row {
  id: string;
  organization_id: string;
  conversation_id?: string;
  external_id: string | null;
  direction?: string;
  status?: string;
  body?: string | null;
  sent_via?: string;
  type?: string;
  [k: string]: unknown;
}

type Filter = [string, unknown, "eq" | "in" | "neq" | "is"];

interface Read {
  n: number;
  envioId: string | null;
  decisao: boolean;
}

const BARE = "3EB06FABDB312F95A4EB7B";
const TEXT = "Olá, Luciano! Somos da RODAÊ bikes elétricas. Teria interesse?\n1. Sim\n2. Não";

type Timestamp = { status: "sent" | "delivered" | "read"; ack: number };
const TIMESTAMP_OF_SENDING: Timestamp = { status: "sent", ack: 0 };
const TIMESTAMPS_WITH_ACK: Timestamp[] = [
  { status: "delivered", ack: 2 },
  { status: "read", ack: 3 },
];

function database(options: { carimbarDepoisDaLeitura?: number; carimbo?: Timestamp } = {}) {
  const sending: Row = {
    id: "envio-ia",
    organization_id: "org-1",
    conversation_id: "conversa-1",
    external_id: null,
    direction: "outbound",
    status: "queued",
    sent_via: "ai",
    body: TEXT,
    type: "chat",
  };
  const messages: Row[] = [sending];
  const conversation: Record<string, unknown> = {
    id: "conversa-1",
    organization_id: "org-1",
    bot_silenced_until: null,
  };

  let echoInserted = false;
  let sendingConfirmed = false;
  const readings: Read[] = [];
  const timestampAfterOfRead = options.carimbarDepoisDaLeitura ?? null;
  const timestampLocal = options.carimbo ?? TIMESTAMP_OF_SENDING;

  const confirmSending = () => {
    sendingConfirmed = true;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.sent_via === "external_device") messages.splice(i, 1);
    }
    Object.assign(sending, { external_id: BARE, status: timestampLocal.status, ack: timestampLocal.ack });
  };

  const matches = (m: Row, filters: Filter[]) =>
    filters.every(([c, v, op]) => {
      if (op === "in") return (v as unknown[]).includes(m[c]);
      if (op === "neq") return m[c] !== v;
      return m[c] === v;
    });

  const noteRead = (filtersLocal: Filter[]) => {
    if (!echoInserted) return;
    readings.push({
      n: readings.length + 1,
      envioId: sending.external_id,
      decisao: filtersLocal.some(([c, , op]) => c === "sent_via" && op === "in"),
    });
    if (!sendingConfirmed && timestampAfterOfRead === readings.length) confirmSending();
  };

  const query = (action: "select" | "delete") => {
    const filtersLocal2: Filter[] = [];
    const q: Record<string, unknown> = {
      eq(c: string, v: unknown) {
        filtersLocal2.push([c, v, "eq"]);
        return q;
      },
      in(c: string, v: unknown[]) {
        filtersLocal2.push([c, v, "in"]);
        return q;
      },
      neq(c: string, v: unknown) {
        filtersLocal2.push([c, v, "neq"]);
        return q;
      },
      is(c: string, v: unknown) {
        filtersLocal2.push([c, v, "is"]);
        return q;
      },
      gte: () => q,
      order: () => q,
      limit: () => q,
      async maybeSingle() {
        const found = messages.find((m) => matches(m, filtersLocal2));
        const response: { data: unknown; error: null } = { data: found ? { id: found.id } : null, error: null };
        noteRead(filtersLocal2);
        return response;
      },
      then(ok: (v: unknown) => unknown) {
        if (action === "delete") {
          for (let i = messages.length - 1; i >= 0; i--) {
            const m = messages[i];
            if (m && matches(m, filtersLocal2)) messages.splice(i, 1);
          }
          return Promise.resolve(ok({ error: null }));
        }
        const matchedItems = messages.filter((m) => matches(m, filtersLocal2)).map((m) => ({ ...m }));
        const responseLocal = { data: matchedItems, error: null };
        noteRead(filtersLocal2);
        return Promise.resolve(ok(responseLocal));
      },
    };
    return q;
  };

  const table = (name: string) => ({
    select: () =>
      name === "conversations"
        ? {
            eq() {
              return this;
            },
            async maybeSingle() {
              return { data: { bot_silenced_until: conversation.bot_silenced_until }, error: null };
            },
          }
        : query("select"),
    delete: () => query("delete"),
    insert: (row: Record<string, unknown>) => ({
      select: () => ({
        async maybeSingle() {
          if (name !== "messages") return { data: { id: "x" }, error: null };
          const newLocal = { id: `eco-${messages.length + 1}`, ...row } as Row;
          const duplicated = messages.some(
            (m) => m.external_id !== null && m.organization_id === newLocal.organization_id && m.external_id === newLocal.external_id,
          );
          if (duplicated) {
            return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          }
          messages.push(newLocal);
          echoInserted = true;
          return { data: { id: newLocal.id }, error: null };
        },
      }),
    }),
    update: (patch: Record<string, unknown>) => {
      if (name === "conversations") Object.assign(conversation, patch);
      const enc: Record<string, unknown> = { error: null };
      enc.eq = () => enc;
      enc.in = () => enc;
      return enc;
    },
  });

  const admin = {
    from: (nameLocal: string) => table(nameLocal),
    rpc: async (fn: string) => {
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };

  return { admin, messages, conversa: conversation, envio: sending, leituras: readings };
}

const SESSION = { id: "sessao-1", organization_id: "org-1" };
const envelope = (p: WahaPayload): WahaEnvelope => ({ event: "message.any", session: "default", payload: p });

const echo = (body: string, id = `true_5513996919846@c.us_${BARE}`): WahaPayload => ({
  id,
  from: "5513996919846@c.us",
  fromMe: true,
  body,
  timestamp: 1_760_000_000,
});

const dispatch = (b: ReturnType<typeof database>, p: WahaPayload, req = "req-1") =>
  dispatchWahaEvent(b.admin as never, SESSION as never, envelope(p), req);

async function measureWindow(): Promise<number> {
  const b = database();
  await dispatch(b, echo(TEXT), "req-sonda");
  return b.leituras.length;
}

const POSITIONS = Array.from({ length: await measureWindow() }, (_, i) => i + 1);

describe("Echo stamped midway through ingestion (#3165)", () => {
  it("Probe: recheck and echo decision surround the inserted timestamp", async () => {
    const b = database({ carimbarDepoisDaLeitura: 1 });

    await dispatch(b, echo(TEXT), "req-sonda-1");

    expect(
      b.leituras.length,
      "a ingestão não leu `messages` duas vezes depois do insert do eco — a janela que este caso mede não existe",
    ).toBeGreaterThanOrEqual(2);
    expect(
      b.leituras[0]!.decisao,
      "a primeira leitura da janela já é a decisão de eco — a ordem mudou e a sonda está medindo outro caminho",
    ).toBe(false);
    expect(b.leituras[0]!.envioId, "o carimbo caiu antes da re-checagem: é a corrida do #3162, não a daqui").toBeNull();

    const decision = b.leituras.find((l) => l.decisao);
    expect(decision, "nenhuma leitura com o filtro de `sent_via` (a decisão de eco) aconteceu").toBeDefined();
    expect(
      decision!.envioId,
      "a decisão leu a linha do envio SEM o id — o carimbo não chegou à janela e o verde seria acidental",
    ).toBe(BARE);

    expect(b.conversa.bot_silenced_until, "a IA foi pausada por ter falado (#3138)").toBeNull();
  });

  for (const k of POSITIONS) {
    it(`⭐ carimbo depois da ${k}ª leitura da janela: o eco continua sendo reconhecido e a IA NÃO é pausada`, async () => {
      const b = database({ carimbarDepoisDaLeitura: k });

      await dispatch(b, echo(TEXT), `req-k${k}`);

      expect(
        b.envio.external_id,
        "o carimbo não chegou a acontecer — este caso passaria sem exercitar a corrida",
      ).toBe(BARE);
      expect(b.leituras.length, `a janela tem menos de ${k} leitura(s): a posição não existe`).toBeGreaterThanOrEqual(k);
      expect(
        b.conversa.bot_silenced_until,
        `carimbo na ${k}ª leitura: o eco foi lido como resposta humana e a IA pausou por 1 h (#3165)`,
      ).toBeNull();
      expect(b.messages.map((m) => m.id), "a mensagem ficou duas vezes na conversa").toEqual(["envio-ia"]);
      expect(b.messages[0]!.external_id).toBe(BARE);
    });
  }

  for (const timestampLocal2 of TIMESTAMPS_WITH_ACK) {
    for (const k of POSITIONS) {
      it(`⭐ carimbo + ack \`${timestampLocal2.status}\` depois da ${k}ª leitura: o id igual basta, o status não restringe`, async () => {
        const b = database({ carimbarDepoisDaLeitura: k, carimbo: timestampLocal2 });

        await dispatch(b, echo(TEXT), `req-${timestampLocal2.status}-k${k}`);

        expect(b.envio.status, "o carimbo não gravou o status pedido — o caso não mede o ack").toBe(timestampLocal2.status);
        expect(
          b.conversa.bot_silenced_until,
          `ack \`${timestampLocal2.status}\` na ${k}ª leitura: a linha carimbada saiu do recorte de status e a IA pausou (#3165)`,
        ).toBeNull();
        expect(b.messages.map((m) => m.id), "a mensagem ficou duas vezes na conversa").toEqual(["envio-ia"]);
      });
    }
  }
});

describe("Controls — echo classification must not broaden", () => {
  it("CONTROL: in-flight queued null-ID send plus same-text echo remains recognized", async () => {
    const b = database();

    await dispatch(b, echo(TEXT), "req-ctrl-1");

    expect(b.conversa.bot_silenced_until, "o eco normal voltou a calar a IA (#519 de volta)").toBeNull();
    expect(b.envio.external_id, "a sonda carimbou sem ter sido pedida").toBeNull();
  });

  it("CONTROL: actual mobile typing with different text STILL pauses", async () => {
    const b = database();

    await dispatch(b, echo("oi, é o Cristiano respondendo do celular"), "req-ctrl-2");

    expect(b.conversa.bot_silenced_until, "o atendente respondeu pelo celular e a IA continuou solta (#371)").not.toBeNull();
  });

  it("CONTROL: without any send, every fromMe message pauses", async () => {
    const b = database();
    b.messages.length = 0;

    await dispatch(b, echo(TEXT), "req-ctrl-3");

    expect(b.conversa.bot_silenced_until).not.toBeNull();
  });

  it("CONTROL: OUR preexisting ID uses normal dedup without INSERT", async () => {
    const b = database();
    Object.assign(b.envio, { external_id: BARE, status: "sent" });

    await dispatch(b, echo(TEXT), "req-ctrl-4");

    expect(b.conversa.bot_silenced_until).toBeNull();
    expect(b.messages).toHaveLength(1);
  });
});
