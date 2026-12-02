import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ audit: auditSpy }));

const channel = vi.hoisted(() => ({
  mensagens: [] as Array<Record<string, unknown>>,

  midia: {} as Record<string, { url: string | null; erro: boolean } | "lanca" | "tempo">,
  baixadas: [] as Array<[string, string, string]>,

  opcoesDoDownload: [] as Array<{ tetoMs?: number } | undefined>,

  aoBaixar: null as null | (() => void),

  paginas: 0,
}));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: () => ({
    async paginaDeConversas(s: string, opts: { limit: number; offset: number }) {
      const all = [{ chatId: "5511900000001@s.whatsapp.net", ultimaEm: null, posicao: 0 }];
      const slice = all.slice(opts.offset, opts.offset + opts.limit);
      return { conversas: slice, lidas: slice.length };
    },
    async paginaDeMensagens(s: string, cLocal: string, opts: { limit: number; offset: number }) {
      channel.paginas += 1;
      const bruto = channel.mensagens.slice(opts.offset, opts.offset + opts.limit);
      return { mensagens: bruto, lidas: bruto.length };
    },
    async baixarMidiaDaMensagem(session: string, chatId: string, messageId: string, options?: { tetoMs?: number }) {
      channel.baixadas.push([session, chatId, messageId]);
      channel.opcoesDoDownload.push(options);
      channel.aoBaixar?.();
      const r = channel.midia[messageId];
      if (r === "lanca") throw new Error("waha_media_500");
      if (r === "tempo") throw new Error("waha_timeout: o WAHA não respondeu em 15000ms (http://canal/x)");
      return r ?? { url: null, erro: false };
    },
  }),
}));

import { rodarUmaRodada } from "@/lib/channels/historico/rodada";
import { MARGEM_PARA_CHAMADA_MS, TETO_DO_DOWNLOAD_MS } from "@/lib/channels/historico/prazo";

const ORG = "org-1";
const IMP = "imp-1";
const TEL = "5511900000001@s.whatsapp.net";
const now = Math.floor(Date.now() / 1000);
type Row = Record<string, unknown>;

function databaseOfLie() {
  const imports = new Map<string, Row>();
  const messages: Row[] = [];
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

  const admin = {
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      if (fn === "fn_titular_apagado_a_pedido") return Promise.resolve({ data: false, error: null });
      if (fn === "fn_upsert_wa_contact") return Promise.resolve({ data: "ct-1", error: null });
      if (fn === "fn_upsert_wa_conversation_importada") return Promise.resolve({ data: "cv-1", error: null });
      if (fn === "emit_event") return Promise.resolve({ data: null, error: null });
      return Promise.resolve({ data: null, error: { message: `rpc inesperada: ${fn}` } });
    },
    from(table: string) {
      if (table === "importacoes_de_historico") {
        return {
          select: () => ({
            eq: (cLocal: string, id: string) => ({
              maybeSingle: async () => ({ data: imports.has(id) ? { ...imports.get(id) } : null, error: null }),
            }),
          }),
          update: (patch: Row) => {
            const filters: Array<[string, unknown]> = [];
            const q = {
              eq: (c: string, v: unknown) => (filters.push([c, v]), q),
              select: async () => {
                const alvos = [...imports.values()].filter((l) => filters.every(([c, v]) => l[c] === v));
                for (const l of alvos) imports.set(l.id as string, { ...l, ...structuredClone(patch) });
                return { data: alvos.map((l) => ({ id: l.id })), error: null };
              },
            };
            return q;
          },
        };
      }
      if (table === "channel_sessions") {
        const q = { eq: () => q, maybeSingle: async () => ({ data: { waha_session_name: "nome-no-canal" }, error: null }) };
        return { select: () => q };
      }
      if (table === "messages") {
        return {
          select: () => {
            let ids: unknown[] = [];
            const q = {
              eq: () => q,
              in: (cLocal: string, v: unknown[]) => ((ids = v), q),
              then: (ok: (v: unknown) => unknown) =>
                Promise.resolve(
                  ok({ data: messages.filter((m) => ids.includes(m.external_id)).map((m) => structuredClone(m)), error: null }),
                ),
            };
            return q;
          },
          insert: async (rows: Row | Row[]) => {
            for (const l of Array.isArray(rows) ? rows : [rows]) {
              messages.push({ id: `m-${messages.length + 1}`, media_url: null, ...structuredClone(l) });
            }
            return { error: null };
          },
          update: (patch: Row) => {
            const filters: Array<[string, unknown]> = [];
            const q = {
              eq: (c: string, v: unknown) => (filters.push([c, v]), q),
              then: (ok: (v: unknown) => unknown) => {
                for (const m of messages.filter((x) => filters.every(([c, v]) => x[c] === v))) {
                  Object.assign(m, structuredClone(patch));
                }
                return Promise.resolve(ok({ error: null }));
              },
            };
            return q;
          },
        };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };
  return { admin, importacoes: imports, messages, rpcs };
}

function newImport(db: ReturnType<typeof databaseOfLie>, extra: Row = {}) {
  db.importacoes.set(IMP, {
    id: IMP,
    organization_id: ORG,
    channel_session_id: "sess-1",
    status: "rodando",
    dias: 30,
    cursor: {},
    conversas_feitas: 0,
    mensagens_gravadas: 0,
    mensagens_existentes: 0,
    mensagens_ignoradas: 0,
    midias_baixadas: 0,
    midias_indisponiveis: 0,
    erro: null,
    ...extra,
  });
}

const idChannel = (n: string) => `false_${TEL}_${n}`;
function image(n: string, ts: number): Row {
  return {
    id: idChannel(n),
    timestamp: ts,
    from: TEL,
    fromMe: false,
    body: "",
    hasMedia: true,
    media: { url: null, mimetype: "image/jpeg", filename: null },
    _data: { key: { remoteJid: TEL, fromMe: false, id: n }, message: { imageMessage: { mimetype: "image/jpeg" } } },
  };
}
function audio(n: string, ts: number): Row {
  return {
    id: idChannel(n),
    timestamp: ts,
    from: TEL,
    fromMe: false,
    body: "",
    hasMedia: true,
    media: { url: null, mimetype: "audio/ogg; codecs=opus", filename: null },
    _data: {
      key: { remoteJid: TEL, fromMe: false, id: n },
      message: { audioMessage: { mimetype: "audio/ogg; codecs=opus" } },
    },
  };
}
const WITHOUT_CEILING = { conversas: 1000, mensagens: 100_000, chamadas: 10_000 };
const emits = (db: ReturnType<typeof databaseOfLie>) => db.rpcs.filter((r) => r.fn === "emit_event");

beforeEach(() => {
  channel.mensagens = [];
  channel.midia = {};
  channel.baixadas = [];
  channel.opcoesDoDownload = [];
  channel.aoBaixar = null;
  channel.paginas = 0;
  auditSpy.mockReset();
});

describe("historical media", () => {
  it("image with URL: records media_url, requests persistence as ingest and counts", async () => {
    channel.mensagens = [image("I1", now - 86_400)];
    channel.midia[idChannel("I1")] = { url: "http://canal/files/i1.jpg", erro: false };
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);

    expect(r.status).toBe("concluida");
    expect(channel.baixadas).toEqual([["nome-no-canal", TEL, idChannel("I1")]]);
    const msg = db.messages[0]!;
    expect(msg.media_url).toBe("http://canal/files/i1.jpg");

    expect(msg.metadata).toMatchObject({ historico_importado: "true" });
    expect(emits(db)).toHaveLength(1);
    expect(emits(db)[0]!.args).toEqual({
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: msg.id,
      p_payload: { message_id: msg.id, conversation_id: "cv-1" },
      p_metadata: { source: "historico_importado" },
      p_organization_id: ORG,
    });
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_baixadas: 1, midias_indisponiveis: 0 });
  });

  it("Focus 5: media.error becomes unavailable, the round continues and does not try again", async () => {
    channel.mensagens = [audio("A1", now - 86_400), image("I2", now - 80_000)];
    channel.midia[idChannel("A1")] = { url: null, erro: true };
    channel.midia[idChannel("I2")] = { url: "http://canal/files/i2.jpg", erro: false };
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);

    expect(r.status).toBe("concluida");
    const n1 = db.messages.find((m) => m.external_id === idChannel("A1"))!;
    expect(n1.metadata).toEqual({ historico_importado: "true", media_status: "indisponivel", importacao_id: IMP });
    expect(n1.media_url).toBeNull();
    expect(emits(db)).toHaveLength(1);
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_baixadas: 1, midias_indisponiveis: 1 });


    channel.baixadas = [];
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(channel.baixadas).toEqual([]);
    expect(emits(db)).toHaveLength(1);
  });

  it("video, document and sticker: no media calls", async () => {
    channel.mensagens = ["video", "document", "sticker"].map((type, i) => ({
      id: idChannel(`F${i}`),
      timestamp: now - 86_400 + i,
      from: TEL,
      fromMe: false,
      body: "",
      hasMedia: true,
      type: type,
      media: { url: null, mimetype: "application/octet-stream", filename: null },
    }));
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(db.messages).toHaveLength(3);
    expect(db.messages.every((m) => (m.metadata as Row).media_status === "fora_do_escopo")).toBe(true);
    expect(channel.baixadas).toEqual([]);
    expect(emits(db)).toHaveLength(0);
  });

  it("media channel exception: round in error, cursor at the last firm point, try later", async () => {
    channel.mensagens = [image("I3", now - 86_400)];
    channel.midia[idChannel("I3")] = "lanca";
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(db.importacoes.get(IMP)!.erro).toContain("waha_media_500");
    expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 0 });

    expect((db.messages[0]!.metadata as Row).media_status).toBe("pendente");
    channel.midia[idChannel("I3")] = { url: "http://canal/files/i3.jpg", erro: false };
    db.importacoes.set(IMP, { ...db.importacoes.get(IMP)!, status: "rodando" });
    const r2 = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r2.status).toBe("concluida");
    expect(db.messages).toHaveLength(1);
    expect(db.messages[0]!.media_url).toBe("http://canal/files/i3.jpg");
  });

  it("download that always launches: rounds 1 and 2 in error (attempts 1 and 2), 3 gives up and continues", async () => {
    channel.mensagens = [image("Q1", now - 90_000), image("Q2", now - 80_000)];
    channel.midia[idChannel("Q1")] = "lanca";
    channel.midia[idChannel("Q2")] = { url: "http://canal/files/q2.jpg", erro: false };
    const db = databaseOfLie();
    newImport(db);
    const q1 = () => db.messages.find((m) => m.external_id === idChannel("Q1"))!;
    const reconnect = () => db.importacoes.set(IMP, { ...db.importacoes.get(IMP)!, status: "rodando" });

    for (const n of [1, 2]) {
      const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
      expect(r.status).toBe("erro");
      expect((q1().metadata as Row).tentativas_midia).toBe(n);
      expect((q1().metadata as Row).media_status).toBe("pendente");
      expect((q1().metadata as Row).historico_importado).toBe("true");
      expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 0 });
      reconnect();
    }
    const r3 = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r3.status).toBe("concluida");
    expect((q1().metadata as Row).media_status).toBe("indisponivel");
    expect(q1().media_url).toBeNull();

    expect(db.messages.find((m) => m.external_id === idChannel("Q2"))!.media_url).toBe("http://canal/files/q2.jpg");
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_indisponiveis: 1, midias_baixadas: 1 });
  });

  it("fails once and then works: ends requested and issued", async () => {
    channel.mensagens = [image("R1", now - 86_400)];
    channel.midia[idChannel("R1")] = "lanca";
    const db = databaseOfLie();
    newImport(db);
    expect((await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING)).status).toBe("erro");
    channel.midia[idChannel("R1")] = { url: "http://canal/files/r1.jpg", erro: false };
    db.importacoes.set(IMP, { ...db.importacoes.get(IMP)!, status: "rodando" });
    expect((await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING)).status).toBe("concluida");
    expect(db.messages[0]!.metadata).toMatchObject({ media_status: "solicitada", historico_importado: "true" });
    expect(emits(db)).toHaveLength(1);

    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_gravadas: 1, mensagens_existentes: 0 });
  });

  it("call ceiling in the middle of media: cursor does not go beyond the page; the redo only solves the outstanding ones", async () => {
    channel.mensagens = [image("P1", now - 90_000), image("P2", now - 80_000), image("P3", now - 70_000)];
    for (const n of ["P1", "P2", "P3"]) channel.midia[idChannel(n)] = { url: `http://canal/files/${n}.jpg`, erro: false };
    const db = databaseOfLie();
    newImport(db);

    const ceiling = { conversas: 10, mensagens: 300, chamadas: 5 };
    const r1 = await rodarUmaRodada(db.admin as never, IMP, ceiling);
    expect(r1.status).toBe("rodando");
    expect(channel.baixadas).toHaveLength(1);
    expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 0, conferida: true });
    expect(db.messages).toHaveLength(3);
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_baixadas: 1 });

    let last = r1;
    for (let i = 0; i < 6 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(db.admin as never, IMP, ceiling);
    }
    expect(last.status).toBe("concluida");

    expect(channel.baixadas.map((b) => b[2]).sort()).toEqual(["P1", "P2", "P3"].map(idChannel));
    expect(emits(db)).toHaveLength(3);
    expect(db.messages).toHaveLength(3);
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_baixadas: 3, midias_indisponiveis: 0, status: "concluida" });

    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_gravadas: 3, mensagens_existentes: 0 });
  });

  it("page redone: the message that was already in the CRM counts as existing ONCE", async () => {
    const text = (n: string, ts: number): Row => ({
      id: idChannel(n),
      timestamp: ts,
      from: TEL,
      fromMe: false,
      body: "oi",
      hasMedia: false,
    });
    channel.mensagens = [text("T1", now - 95_000), image("P1", now - 90_000), image("P2", now - 80_000)];
    for (const n of ["P1", "P2"]) channel.midia[idChannel(n)] = { url: `http://canal/files/${n}.jpg`, erro: false };
    const db = databaseOfLie();
    newImport(db);

    db.messages.push({ id: "m-vivo", organization_id: ORG, external_id: idChannel("T1"), metadata: {} });
    const ceiling = { conversas: 10, mensagens: 300, chamadas: 3 };
    let last = await rodarUmaRodada(db.admin as never, IMP, ceiling);
    for (let i = 0; i < 6 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(db.admin as never, IMP, ceiling);
    }
    expect(last.status).toBe("concluida");
    expect(db.messages).toHaveLength(3);
    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_gravadas: 2, mensagens_existentes: 1 });
  });

  it("round deadline: download does not start without time for it; stop with the cursor steady and continue to the next", async () => {
    const names = ["D1", "D2", "D3", "D4", "D5"];
    channel.mensagens = names.map((n, i) => image(n, now - 90_000 + i));
    for (const n of names) channel.midia[idChannel(n)] = { url: `http://canal/files/${n}.jpg`, erro: false };

    let clock = 0;
    channel.aoBaixar = () => {
      clock += 10_000;
    };
    const db = databaseOfLie();
    newImport(db);
    const round = () => {
      const deadline = clock + 45_000;
      return rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING, { prazo: deadline, relogio: () => clock }).then((r) => ({
        r,
        prazo: deadline,
      }));
    };

    const { r: r1, prazo: p1 } = await round();
    expect(r1.status).toBe("rodando");

    expect(clock).toBeLessThanOrEqual(p1);
    expect(channel.baixadas.length).toBeGreaterThan(0);
    expect(channel.baixadas.length).toBeLessThan(names.length);

    expect(channel.opcoesDoDownload.every((o) => o?.tetoMs === TETO_DO_DOWNLOAD_MS)).toBe(true);
    expect(TETO_DO_DOWNLOAD_MS).toBeLessThanOrEqual(MARGEM_PARA_CHAMADA_MS);

    expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 0 });

    let last = r1;
    for (let i = 0; i < 10 && last.status === "rodando"; i++) {
      const { r, prazo: deadline } = await round();
      expect(clock).toBeLessThanOrEqual(deadline);
      last = r;
    }
    expect(last.status).toBe("concluida");
    expect(channel.baixadas.map((b) => b[2]).sort()).toEqual(names.map(idChannel));
    expect(emits(db)).toHaveLength(names.length);
    expect(db.importacoes.get(IMP)).toMatchObject({
      midias_baixadas: names.length,
      mensagens_gravadas: names.length,
      mensagens_existentes: 0,
    });
  });

  it("round deadline: no time for a call, no page requests from the channel", async () => {
    channel.mensagens = [image("E1", now - 86_400)];
    const db = databaseOfLie();
    newImport(db, { cursor: { indiceConversa: 0, offsetMensagens: 0, desde: now - 30 * 86_400 } });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING, {
      prazo: 1_000 + MARGEM_PARA_CHAMADA_MS - 1,
      relogio: () => 1_000,
    });
    expect(r.status).toBe("rodando");
    expect(channel.paginas).toBe(0);
    expect(db.messages).toHaveLength(0);
    expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 0 });
  });

  it("media without URL and without error: count attempt, become unavailable on the 3rd and the import completes", async () => {
    const names = ["N1", "N2", "N3", "N4"];
    channel.mensagens = names.map((n, i) => image(n, now - 90_000 + i));
    for (const n of names) channel.midia[idChannel(n)] = { url: null, erro: false };
    let clock = 0;
    channel.aoBaixar = () => {
      clock += 10_000;
    };
    const db = databaseOfLie();
    newImport(db);
    let last = { status: "rodando" } as Awaited<ReturnType<typeof rodarUmaRodada>>;
    for (let i = 0; i < 30 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING, { prazo: clock + 45_000, relogio: () => clock });
    }
    expect(last.status).toBe("concluida");
    for (const n of names) {
      const m = db.messages.find((x) => x.external_id === idChannel(n))!;
      expect(m.metadata).toMatchObject({ media_status: "indisponivel", tentativas_midia: 3 });
      expect(channel.baixadas.filter((b) => b[2] === idChannel(n))).toHaveLength(3);
    }
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_indisponiveis: names.length, midias_baixadas: 0 });
  });

  it("timeout on ONE download account attempt and moves on to the next media, without causing the import to error", async () => {
    channel.mensagens = [image("T1", now - 90_000), image("T2", now - 80_000)];
    channel.midia[idChannel("T1")] = "tempo";
    channel.midia[idChannel("T2")] = { url: "http://canal/files/t2.jpg", erro: false };
    const db = databaseOfLie();
    newImport(db);
    const r1 = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r1.status).not.toBe("erro");
    expect(db.importacoes.get(IMP)!.erro ?? null).toBeNull();
    const t1 = () => db.messages.find((m) => m.external_id === idChannel("T1"))!;
    expect(t1().metadata).toMatchObject({ media_status: "pendente", tentativas_midia: 1 });

    expect(db.messages.find((m) => m.external_id === idChannel("T2"))!.media_url).toBe("http://canal/files/t2.jpg");

    let last = r1;
    for (let i = 0; i < 6 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
      expect(last.status).not.toBe("erro");
    }
    expect(last.status).toBe("concluida");
    expect(t1().metadata).toMatchObject({ media_status: "indisponivel", tentativas_midia: 3 });
    expect(db.importacoes.get(IMP)).toMatchObject({ midias_indisponiveis: 1, midias_baixadas: 1 });
  });

  it("channel off air in the media (transport that is not time) continues to lead the round to error", async () => {
    channel.mensagens = [image("F1", now - 86_400)];
    channel.midia[idChannel("F1")] = "lanca";
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(db.importacoes.get(IMP)!.erro).toContain("waha_media_500");
  });

  it("only emits persist_requested: no other events, no derivation", async () => {
    channel.mensagens = [image("I4", now - 86_400)];
    channel.midia[idChannel("I4")] = { url: "http://canal/files/i4.jpg", erro: false };
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(new Set(db.rpcs.map((r) => r.fn))).toEqual(
      new Set(["fn_titular_apagado_a_pedido", "fn_upsert_wa_contact", "fn_upsert_wa_conversation_importada", "emit_event"]),
    );
    expect(emits(db).map((e) => e.args.p_event_type)).toEqual(["media.persist_requested"]);
    expect(auditSpy).not.toHaveBeenCalled();
  });
});
