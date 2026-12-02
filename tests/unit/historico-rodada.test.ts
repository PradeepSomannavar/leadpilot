import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as IngestModule from "@/lib/waha/ingest";


const auditSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ audit: auditSpy }));



const espioes = vi.hoisted(() => ({
  dispatch: vi.fn(),
  posEntrada: vi.fn(),
  marcar: vi.fn(),

  recuperacao: vi.fn(),
}));

const notices = vi.hoisted(() => ({
  cliente: vi.fn(),
  resumo: vi.fn(),
  fechar: vi.fn(),
}));
vi.mock("@/lib/waha/ingest", async (orig) => ({
  ...(await orig<typeof IngestModule>()),
  dispatchWahaEvent: espioes.dispatch,
}));
vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: espioes.posEntrada,
  aplicarEfeitosDaRecuperacao: espioes.recuperacao,
}));
vi.mock("@/lib/channels/marcar-conversa", () => ({ marcarConversaComMensagem: espioes.marcar }));
vi.mock("@/lib/channels/historico/avisos-da-queda", () => ({
  avisarClienteSemResposta: notices.cliente,
  avisarResumoDaRecuperacao: notices.resumo,
  fecharResumoDaRecuperacao: notices.fechar,
}));


const channel = vi.hoisted(() => ({
  chats: [] as Array<Record<string, unknown>>,
  mensagens: {} as Record<string, Array<Record<string, unknown>>>,
  falha: null as string | null,
  chamadas: [] as string[],

  maxPorPagina: Number.POSITIVE_INFINITY,

  aoLerMensagens: null as null | (() => void),

  telefoneDoLid: {} as Record<string, string>,

  falhaNoLid: null as string | null,
}));
vi.mock("@/lib/waha/client", () => ({
  getWahaClient: () => ({
    async paginaDeConversas(session: string, opts: { limit: number; offset: number }) {
      channel.chamadas.push(`chats:${session}:${opts.offset}`);
      const slice = channel.chats.slice(opts.offset, opts.offset + opts.limit);
      const conversationsLocal = slice
        .map((c, i) => ({ chatId: c.id as string, ultimaEm: (c.ultimaEm as number) ?? null, posicao: opts.offset + i }))
        .filter((c) => !c.chatId.endsWith("@g.us") && c.chatId !== "status@broadcast");
      return { conversas: conversationsLocal, lidas: slice.length };
    },
    async resolvePhoneForLid(session: string, lid: string, opts: { falhaLanca?: boolean } = {}) {
      channel.chamadas.push(`lid:${session}:${lid}`);
      if (channel.falhaNoLid) {
        if (opts.falhaLanca) throw new Error(channel.falhaNoLid);
        return null;
      }
      return channel.telefoneDoLid[lid] ?? null;
    },
    async paginaDeMensagens(session: string, chatId: string, opts: { limit: number; offset: number; desde: number }) {
      channel.chamadas.push(`msgs:${session}:${chatId}:${opts.offset}:${opts.limit}`);
      if (channel.falha) throw new Error(channel.falha);
      channel.aoLerMensagens?.();
      const bruto = (channel.mensagens[chatId] ?? [])
        .filter((m) => typeof m.timestamp === "number" && (m.timestamp as number) >= opts.desde)
        .sort((a, b) => (a.timestamp as number) - (b.timestamp as number))
        .slice(opts.offset, opts.offset + Math.min(opts.limit, channel.maxPorPagina));

      return { mensagens: bruto.filter((m) => !m.invalido), lidas: bruto.length };
    },
  }),
}));

import { rodarUmaRodada } from "@/lib/channels/historico/rodada";

const ORG = "org-1";
const SESSION = "sess-1";
const IMP = "imp-1";
const now = Math.floor(Date.now() / 1000);
const DAY = 86_400;

type Row = Record<string, unknown>;



function databaseOfLie() {
  const imports = new Map<string, Row>();
  const messages: Row[] = [];
  const conversations = new Map<string, Row>();
  const contacts = new Map<string, string>();
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const tablesTocadas: string[] = [];

  const records: Row[] = [];
  let failureInRecords: string | null = null;

  const deleted = new Set<string>();
  let failureInBrand: string | null = null;
  let beforeInsert: (() => void) | null = null;

  let forkInsert: ((rows: Row | Row[]) => Row | null) | null = null;

  const colide = (l: Row, against: Row[]) =>
    against.some((m) => m.organization_id === l.organization_id && m.external_id === l.external_id);

  const admin = {
    rpc(fn: string, args: Record<string, unknown>) {
      rpcs.push({ fn, args });
      if (fn === "fn_titular_apagado_a_pedido") {
        if (failureInBrand) return Promise.resolve({ data: null, error: { message: failureInBrand } });
        return Promise.resolve({ data: deleted.has(args.p_telefone as string) || deleted.has(args.p_lid as string), error: null });
      }
      if (fn === "fn_upsert_wa_contact") {
        if (args.p_phone != null && !/^\+\d{8,15}$/.test(String(args.p_phone))) {
          return Promise.resolve({ data: null, error: { code: "23514", message: 'new row for relation "contacts" violates check constraint "contacts_phone_e164_format"' } });
        }
        const key = `${args.p_kind}:${args.p_kind === "lid" ? args.p_lid : args.p_phone}`;
        if (!contacts.has(key)) contacts.set(key, `ct-${contacts.size + 1}`);
        return Promise.resolve({ data: contacts.get(key), error: null });
      }
      if (fn === "fn_upsert_wa_conversation_importada") {
        const existing = [...conversations.values()].find(
          (c) => c.organization_id === args.p_org && c.contact_id === args.p_contact && c.channel_session_id === args.p_session,
        );
        if (existing) return Promise.resolve({ data: existing.id, error: null });
        const id = `cv-${conversations.size + 1}`;
        conversations.set(id, {
          id,
          organization_id: args.p_org,
          contact_id: args.p_contact,
          channel_session_id: args.p_session,
          status: "closed",
          assigned_to_user_id: null,
        });
        return Promise.resolve({ data: id, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `rpc inesperada: ${fn}` } });
    },
    from(table: string) {
      tablesTocadas.push(table);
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
      if (table === "conversations") {

        const filters: Array<[string, unknown]> = [];
        const q = {
          eq: (c: string, v: unknown) => (filters.push([c, v]), q),
          maybeSingle: async () => {
            const id = filters.find(([c]) => c === "id")?.[1] as string | undefined;
            const row = id ? conversations.get(id) : undefined;
            return { data: row ? { last_outbound_at: (row.last_outbound_at as string | undefined) ?? null } : null, error: null };
          },
        };
        return { select: () => q };
      }
      if (table === "channel_sessions") {
        const q = {
          eq: () => q,
          maybeSingle: async () => ({ data: { waha_session_name: "nome-no-canal" }, error: null }),
        };
        return { select: () => q };
      }
      if (table === "contacts") {

        return {
          select: () => {
            const filters: Array<(l: Row) => boolean> = [];
            let limit = Number.POSITIVE_INFINITY;
            const q = {
              eq: (c: string, v: unknown) => (filters.push((l) => l[c] === v), q),
              is: (c: string, v: unknown) => (filters.push((l) => l[c] === v), q),
              in: (c: string, vs: unknown[]) => (filters.push((l) => vs.includes(l[c])), q),
              limit: (n: number) => ((limit = n), q),
              then: (ok: (v: unknown) => unknown) => {
                if (failureInRecords) return Promise.resolve(ok({ data: null, error: { message: failureInRecords } }));
                const achadas = records.filter((l) => filters.every((f) => f(l))).slice(0, limit);
                return Promise.resolve(ok({ data: achadas, error: null }));
              },
            };
            return q;
          },
        };
      }
      if (table === "messages") {
        return {
          select: () => {
            let org: unknown = null;
            let ids: unknown[] = [];
            const q = {
              eq: (cLocal: string, v: unknown) => ((org = v), q),
              in: (cLocal: string, v: unknown[]) => ((ids = v), q),
              then: (ok: (v: unknown) => unknown) =>
                Promise.resolve(
                  ok({
                    data: messages
                      .filter((m) => m.organization_id === org && ids.includes(m.external_id))
                      .map((m) => ({ external_id: m.external_id })),
                    error: null,
                  }),
                ),
            };
            return q;
          },
          insert: async (rows: Row | Row[]) => {
            if (beforeInsert) {
              const f = beforeInsert;
              beforeInsert = null;
              f();
            }
            const forcado = forkInsert?.(rows) ?? null;
            if (forcado) return { error: forcado };
            const batch = Array.isArray(rows) ? rows : [rows];
            const accepted: Row[] = [];
            for (const l of batch) {
              if (colide(l, messages) || colide(l, accepted)) {
                return { error: { code: "23505", message: 'duplicate key value violates "messages_org_external_id_unique"' } };
              }
              accepted.push(l);
            }
            messages.push(...accepted.map((l) => structuredClone(l)));
            return { error: null };
          },
        };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };

  return {
    admin,
    importacoes: imports,
    messages,
    conversations,
    rpcs,
    tabelasTocadas: tablesTocadas,
    apagados: deleted,
    fichas: records,
    falharNasFichas(msg: string) {
      failureInRecords = msg;
    },
    falharNaMarca(msg: string) {
      failureInBrand = msg;
    },
    webhookAntesDoInsert(l: Row) {
      beforeInsert = () => messages.push(l);
    },
    forcarInsert(f: (rows: Row | Row[]) => Row | null) {
      forkInsert = f;
    },
  };
}

function newImport(db: ReturnType<typeof databaseOfLie>, extra: Row = {}) {
  db.importacoes.set(IMP, {
    id: IMP,
    organization_id: ORG,
    channel_session_id: SESSION,
    status: "rodando",
    dias: 30,
    cursor: {},
    conversas_feitas: 0,
    mensagens_gravadas: 0,
    mensagens_existentes: 0,
    mensagens_ignoradas: 0,
    erro: null,
    ...extra,
  });
}

const TEL = "5511900000001@s.whatsapp.net";
const LID = "111111111111111@lid";

function acervoPattern() {
  channel.chats = [
    { id: TEL, ultimaEm: now - DAY },
    { id: "120363000000000001@g.us", ultimaEm: now },
    { id: LID, ultimaEm: now - DAY },
  ];
  channel.mensagens = {
    [TEL]: [
      { id: `false_${TEL}_A1`, from: TEL, fromMe: false, body: "oi", timestamp: now - 3 * DAY, _data: { pushName: "Ana" } },
      { id: `true_${TEL}_A2`, from: "5511999999999@c.us", to: TEL, fromMe: true, body: "olá", timestamp: now - 2 * DAY },

      { id: `false_${TEL}_A3`, from: TEL, type: "reaction", reaction: { text: "👍", messageId: "x" }, timestamp: now - 2 * DAY + 1 },

      { from: TEL, body: "sem id", timestamp: now - 2 * DAY + 2 },

      { id: `false_${TEL}_A0`, from: TEL, body: "antiga", timestamp: now - 40 * DAY },
    ],
    [LID]: [
      {
        id: `false_${LID}_B1`,
        from: LID,
        fromMe: false,
        body: "bom dia",
        timestamp: now - 5 * DAY,
        _data: { key: { remoteJidAlt: "5511900000002@s.whatsapp.net" } },
      },
      { id: `true_${LID}_B2`, from: "5511999999999@c.us", to: LID, fromMe: true, body: "bom dia!", timestamp: now - 4 * DAY },
    ],
  };
}

const WITHOUT_CEILING = { conversas: 1000, mensagens: 100_000, chamadas: 10_000 };

beforeEach(() => {
  channel.falha = null;
  channel.chamadas = [];
  channel.maxPorPagina = Number.POSITIVE_INFINITY;
  channel.aoLerMensagens = null;
  channel.telefoneDoLid = {};
  channel.falhaNoLid = null;
  auditSpy.mockReset();
  espioes.dispatch.mockReset();
  espioes.posEntrada.mockReset();
  espioes.marcar.mockReset();
  espioes.recuperacao.mockReset();
  notices.cliente.mockReset();
  notices.resumo.mockReset();
  notices.fechar.mockReset();
  acervoPattern();
});

describe("rodarUmaRodada", () => {
  it.each(["0@s.whatsapp.net", "0@c.us"])("ignore warnings from %s and import subsequent chats (#3519)", async (chat) => {
    channel.chats.unshift({ id: chat, ultimaEm: now });
    channel.mensagens[chat] = [
      { id: `false_${chat}_AVISO`, from: chat, fromMe: false, body: "Aviso do WhatsApp", timestamp: now - DAY },
    ];
    const db = databaseOfLie();
    newImport(db);


    const first = await rodarUmaRodada(db.admin as never, IMP, { conversas: 1, mensagens: 300 });
    expect(first).toEqual({ status: "rodando", gravadas: 0, existentes: 0 });
    expect(db.importacoes.get(IMP)).toMatchObject({
      cursor: { indiceConversa: 1, offsetMensagens: 0 },
      mensagens_ignoradas: 1,
      erro: null,
    });
    expect(db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact")).toHaveLength(0);

    expect(await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING)).toEqual({ status: "concluida", gravadas: 4, existentes: 0 });
    expect(db.importacoes.get(IMP)).toMatchObject({ status: "concluida", mensagens_gravadas: 4, mensagens_ignoradas: 3, erro: null });
    expect(db.messages.map((m) => m.external_id).sort()).toEqual([`false_${TEL}_A1`, "A2", `false_${LID}_B1`, "B2"].sort());
    const contacts = db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args);
    expect(contacts).toContainEqual(expect.objectContaining({ p_kind: "phone", p_phone: "+5511900000001" }));
    expect(contacts).toContainEqual(expect.objectContaining({ p_kind: "lid", p_lid: "111111111111111", p_phone: "+5511900000002" }));
    expect(contacts.every((c) => c.p_chat_id !== chat)).toBe(true);
    expect(espioes.dispatch).not.toHaveBeenCalled();
    expect(espioes.posEntrada).not.toHaveBeenCalled();
  });

  it("records contact, conversation and marked messages as history, and completes", async () => {
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);

    expect(r).toEqual({ status: "concluida", gravadas: 4, existentes: 0 });

    const contacts = db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args);
    expect(contacts).toContainEqual(
      expect.objectContaining({ p_org: ORG, p_kind: "phone", p_phone: "+5511900000001", p_lid: null, p_chat_id: TEL, p_notify: "Ana" }),
    );
    expect(contacts).toContainEqual(
      expect.objectContaining({ p_org: ORG, p_kind: "lid", p_phone: "+5511900000002", p_lid: "111111111111111", p_chat_id: LID }),
    );
    expect(db.rpcs.filter((x) => x.fn === "fn_upsert_wa_conversation_importada").length).toBeGreaterThanOrEqual(2);


    const dates = db.rpcs.filter((x) => x.fn === "fn_upsert_wa_conversation_importada").map((x) => x.args.p_last_message_at);
    expect(new Set(dates)).toEqual(new Set([new Date((now - DAY) * 1000).toISOString()]));
    expect(db.messages.map((m) => m.external_id).sort()).toEqual(
      [`false_${TEL}_A1`, "A2", `false_${LID}_B1`, "B2"].sort(),
    );
    for (const m of db.messages) {
      expect(m.metadata).toMatchObject({ historico_importado: "true" });
      expect(m.organization_id).toBe(ORG);
      expect(m.channel_session_id).toBe(SESSION);
    }

    expect(channel.chamadas.every((c) => c.split(":")[1] === "nome-no-canal")).toBe(true);
    const imp = db.importacoes.get(IMP)!;
    expect(imp).toMatchObject({
      status: "concluida",
      conversas_feitas: 2,
      mensagens_gravadas: 4,
      mensagens_existentes: 0,
      mensagens_ignoradas: 2,
    });
  });

  it("stores `desde` at the cursor in the first round and reuses it in the following", async () => {
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, { conversas: 1, mensagens: 300 });
    const since = (db.importacoes.get(IMP)!.cursor as { desde: number }).desde;
    expect(since).toBeGreaterThanOrEqual(now - 30 * DAY - 5);
    expect(since).toBeLessThanOrEqual(now - 30 * DAY + 5);
    await rodarUmaRodada(db.admin as never, IMP, { conversas: 1, mensagens: 300 });
    expect((db.importacoes.get(IMP)!.cursor as { desde: number }).desde).toBe(since);
  });

  it("resumption: rounds of 1 conversation reach the SAME total as a round without a ceiling, without repeating", async () => {
    const entire = databaseOfLie();
    newImport(entire);
    await rodarUmaRodada(entire.admin as never, IMP, WITHOUT_CEILING);

    const fatiada = databaseOfLie();
    newImport(fatiada);
    const first = await rodarUmaRodada(fatiada.admin as never, IMP, { conversas: 1, mensagens: 300 });
    expect(first.status).toBe("rodando");
    expect(fatiada.messages.map((m) => m.external_id).sort()).toEqual([`false_${TEL}_A1`, "A2"].sort());
    expect(fatiada.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 1, offsetMensagens: 0 });

    let last = first;
    for (let i = 0; i < 5 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(fatiada.admin as never, IMP, { conversas: 1, mensagens: 300 });
    }
    expect(last.status).toBe("concluida");
    const ids = fatiada.messages.map((m) => m.external_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual(entire.messages.map((m) => m.external_id).sort());
    const a = fatiada.importacoes.get(IMP)!;
    const b = entire.importacoes.get(IMP)!;
    for (const k of ["conversas_feitas", "mensagens_gravadas", "mensagens_existentes", "mensagens_ignoradas"]) {
      expect(a[k]).toBe(b[k]);
    }
  });

  it("Message ceiling cuts off mid-conversation and next round continues from offset", async () => {
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, { conversas: 10, mensagens: 1 });

    expect(r).toMatchObject({ status: "rodando", gravadas: 0 });
    expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 1, conferida: false });
    let last = r;
    for (let i = 0; i < 40 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(db.admin as never, IMP, { conversas: 10, mensagens: 1 });
    }
    expect(last.status).toBe("concluida");
    expect(db.messages).toHaveLength(4);
  });

  it("Focus 2: message that the webhook has already recorded counts as existing and is not inserted", async () => {
    const db = databaseOfLie();
    newImport(db);

    db.messages.push({ organization_id: ORG, external_id: "A2" });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r).toEqual({ status: "concluida", gravadas: 3, existentes: 1 });
    expect(db.messages.filter((m) => m.external_id === "A2")).toHaveLength(1);
    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_existentes: 1, mensagens_gravadas: 3 });
  });

  it("Focus 2: race with the webhook (23505 in the insert) becomes existing and the round continues", async () => {
    const db = databaseOfLie();
    newImport(db);
    db.webhookAntesDoInsert({ organization_id: ORG, external_id: `false_${TEL}_A1` });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r).toEqual({ status: "concluida", gravadas: 3, existentes: 1 });
    expect(db.messages.filter((m) => m.external_id === `false_${TEL}_A1`)).toHaveLength(1);
    expect(db.messages.map((m) => m.external_id)).toEqual(expect.arrayContaining(["A2", `false_${LID}_B1`, "B2"]));
  });

  it("line by line after 23505: error in the middle does not lose the lines already recorded from the counter", async () => {
    const db = databaseOfLie();
    newImport(db);
    db.forcarInsert((l) =>
      Array.isArray(l) ? { code: "23505", message: "duplicate key" }
      : l.external_id === "A2" ? { code: "XX000", message: "caiu" }
      : null,
    );
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(db.messages.map((m) => m.external_id)).toEqual([`false_${TEL}_A1`]);
    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_gravadas: 1 });
  });

  it("Focus 3: existing open conversation receives old ones without changing status, owner, stamp or unread", async () => {
    const db = databaseOfLie();
    newImport(db);

    const before = {
      id: "cv-aberta",
      organization_id: ORG,
      contact_id: "ct-1",
      channel_session_id: SESSION,
      status: "open",
      assigned_to_user_id: "u-1",
      last_message_at: "2026-10-19T12:00:00.000Z",
      last_message_preview: "mensagem de ontem",
      last_message_direction: "inbound",
      unread_count_for_assignee: 3,
    };
    db.conversations.set("cv-aberta", { ...before });
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(db.conversations.get("cv-aberta")).toEqual(before);
    const ofOpen = db.messages.filter((m) => m.conversation_id === "cv-aberta").map((m) => m.external_id);
    expect(ofOpen.sort()).toEqual([`false_${TEL}_A1`, "A2"].sort());
    expect(db.tabelasTocadas).not.toContain("conversations");
  });

  it("channel error: error status, message recorded and cursor preserved", async () => {
    const db = databaseOfLie();
    const cursor = { indiceConversa: 2, offsetMensagens: 0, desde: now - 30 * DAY };
    newImport(db, { cursor, mensagens_gravadas: 2 });
    channel.falha = "waha_messages_500";
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r).toEqual({ status: "erro", gravadas: 0, existentes: 0 });
    const imp = db.importacoes.get(IMP)!;
    expect(imp.status).toBe("erro");
    expect(imp.erro).toContain("waha_messages_500");
    expect(imp.cursor).toEqual({ ...cursor, conferida: false });
    expect(imp.mensagens_gravadas).toBe(2);
  });

  it("import that is not running does not run", async () => {
    const db = databaseOfLie();
    newImport(db, { status: "cancelada" });
    await expect(rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING)).rejects.toThrow("importacao_nao_esta_rodando");
    expect(channel.chamadas).toEqual([]);
  });

  it("nothing triggers: no dispatch, no post-entry, no conversation stamp, no emit_event", async () => {
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(espioes.dispatch).not.toHaveBeenCalled();
    expect(espioes.posEntrada).not.toHaveBeenCalled();
    expect(espioes.marcar).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
    const fns = new Set(db.rpcs.map((x) => x.fn));
    expect([...fns].sort()).toEqual([
      "fn_titular_apagado_a_pedido",
      "fn_upsert_wa_contact",
      "fn_upsert_wa_conversation_importada",
    ]);
    expect(new Set(db.tabelasTocadas)).toEqual(new Set(["importacoes_de_historico", "channel_sessions", "messages"]));
  });

  it("LGPD (doc 186, B): anyone who was deleted on request will not return — no contact, no conversation, no message", async () => {
    const db = databaseOfLie();
    db.apagados.add("+5511900000001");
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);

    expect(r.status).toBe("concluida");

    const questions = db.rpcs.filter((x) => x.fn === "fn_titular_apagado_a_pedido").map((x) => x.args);
    expect(questions).toContainEqual({ p_org: ORG, p_telefone: "+5511900000001", p_lid: null });
    const contacts = db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args.p_chat_id);
    expect(contacts).not.toContain(TEL);
    expect(contacts).toContain(LID);
    expect(db.messages.map((m) => m.external_id).sort()).toEqual([`false_${LID}_B1`, "B2"].sort());
    expect([...db.conversations.values()]).toHaveLength(1);

    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_gravadas: 2, mensagens_ignoradas: 4 });
  });

  it("LGPD: the brand is also valid for the chat handle", async () => {
    const db = databaseOfLie();
    db.apagados.add("111111111111111");
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args.p_chat_id)).toEqual([TEL]);
    expect(db.messages.every((m) => !String(m.external_id).includes("B"))).toBe(true);
  });

  it("LGPD: conversation with two phones, only the second dialed, does not enter", async () => {
    (channel.mensagens[LID] ??= []).push({
      id: `false_${LID}_B3`,
      from: LID,
      fromMe: false,
      body: "sou eu de novo",
      timestamp: now - 3 * DAY,
      _data: { key: { remoteJidAlt: "5511900000003@s.whatsapp.net" } },
    });
    const db = databaseOfLie();
    db.apagados.add("+5511900000003");
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    const questions = db.rpcs.filter((x) => x.fn === "fn_titular_apagado_a_pedido").map((x) => x.args.p_telefone);
    expect(questions).toEqual(expect.arrayContaining(["+5511900000002", "+5511900000003"]));
    expect(db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args.p_chat_id)).toEqual([TEL]);
    expect(db.messages.some((m) => String(m.external_id).includes("B"))).toBe(false);
  });

  it("LGPD: marked identity that only appears on the 3rd page: nothing from the conversation stays in the bank", async () => {
    channel.maxPorPagina = 1;
    (channel.mensagens[LID] ??= []).push(
      {
        id: `false_${LID}_B3`,
        from: LID,
        fromMe: false,
        body: "sou eu de novo",
        timestamp: now - 3 * DAY,
        _data: { key: { remoteJidAlt: "5511900000003@s.whatsapp.net" } },
      },
      { id: `true_${LID}_B4`, from: "5511999999999@c.us", to: LID, fromMe: true, body: "ok", timestamp: now - 2 * DAY },
    );
    const db = databaseOfLie();
    db.apagados.add("+5511900000003");
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("concluida");


    expect(db.messages.some((m) => String(m.external_id).includes("B"))).toBe(false);
    expect(db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args.p_chat_id)).toEqual([TEL]);
    expect([...db.conversations.values()]).toHaveLength(1);

    expect(channel.chamadas.filter((c) => c.startsWith(`msgs:nome-no-canal:${LID}:`))).toHaveLength(3);

    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_ignoradas: 5 });
  });

  it("LGPD: the conference goes through rounds: mark on the 3rd page, rounds of 1 message, nothing enters", async () => {
    channel.chats = [{ id: LID, ultimaEm: now - DAY }];
    (channel.mensagens[LID] ??= []).push({
      id: `false_${LID}_B3`,
      from: LID,
      fromMe: false,
      body: "sou eu de novo",
      timestamp: now - 3 * DAY,
      _data: { key: { remoteJidAlt: "5511900000003@s.whatsapp.net" } },
    });
    const db = databaseOfLie();
    db.apagados.add("+5511900000003");
    newImport(db);
    let r = await rodarUmaRodada(db.admin as never, IMP, { conversas: 10, mensagens: 1 });
    expect(db.importacoes.get(IMP)!.cursor).toMatchObject({ indiceConversa: 0, offsetMensagens: 1, conferida: false });
    for (let i = 0; i < 10 && r.status === "rodando"; i++) {
      r = await rodarUmaRodada(db.admin as never, IMP, { conversas: 10, mensagens: 1 });
    }
    expect(r.status).toBe("concluida");
    expect(db.messages).toHaveLength(0);
    expect(db.rpcs.some((x) => x.fn === "fn_upsert_wa_contact")).toBe(false);
  });

  it("LGPD: transport failure when resolving the phone from lid to round without recording (closed failure)", async () => {
    channel.chats = [{ id: LID, ultimaEm: now - DAY }];
    channel.falhaNoLid = "fetch failed";
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(String(db.importacoes.get(IMP)?.erro)).toContain("fetch failed");
    expect(db.messages).toHaveLength(0);
    expect(db.rpcs.some((x) => x.fn === "fn_upsert_wa_contact")).toBe(false);
  });

  it("LGPD: chat @lid without a telephone number in the collection is checked by the telephone number that the channel resolves", async () => {
    channel.mensagens[LID] = [
      { id: `false_${LID}_B1`, from: LID, fromMe: false, body: "bom dia", timestamp: now - 5 * DAY },
    ];
    channel.telefoneDoLid["111111111111111"] = "+5511900000009";
    const db = databaseOfLie();
    db.apagados.add("+5511900000009");
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(db.rpcs.filter((x) => x.fn === "fn_upsert_wa_contact").map((x) => x.args.p_chat_id)).toEqual([TEL]);
    expect(db.messages.some((m) => String(m.external_id).includes("B"))).toBe(false);
  });

  it("LGPD: error in the brand question for the round without creating contact (closed failure)", async () => {
    const db = databaseOfLie();
    db.falharNaMarca("permission denied");
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(db.rpcs.some((x) => x.fn === "fn_upsert_wa_contact")).toBe(false);
    expect(db.messages).toHaveLength(0);
    expect(String(db.importacoes.get(IMP)?.erro)).toContain("fn_titular_apagado_a_pedido");
  });

  it("channel that returns LESS than the order, with more items later: no message skipped", async () => {
    channel.maxPorPagina = 1;
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("concluida");
    expect(db.messages.map((m) => m.external_id).sort()).toEqual(
      [`false_${TEL}_A1`, "A2", `false_${LID}_B1`, "B2"].sort(),
    );
  });

  it("entire page rejected by schema does not end the conversation", async () => {
    channel.maxPorPagina = 2;
    channel.mensagens[TEL] = [
      { id: `false_${TEL}_X1`, invalido: true, timestamp: now - 9 * DAY },
      { id: `false_${TEL}_X2`, invalido: true, timestamp: now - 8 * DAY },
      { id: `false_${TEL}_A1`, from: TEL, fromMe: false, body: "oi", timestamp: now - 3 * DAY },
    ];
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(db.messages.map((m) => m.external_id)).toContain(`false_${TEL}_A1`);
  });

  it("200 old conversations: the round respects the call ceiling and the cursor advances", async () => {
    channel.chats = Array.from({ length: 200 }, (_, i) => ({
      id: `55119${String(i).padStart(8, "0")}@s.whatsapp.net`,
      ultimaEm: now - 100 * DAY,
    }));
    const db = databaseOfLie();
    newImport(db);
    const r = await rodarUmaRodada(db.admin as never, IMP, { conversas: 3, mensagens: 300, chamadas: 2 });
    expect(channel.chamadas.length).toBeLessThanOrEqual(2);
    expect(channel.chamadas.every((c) => c.startsWith("chats:"))).toBe(true);
    expect(r.status).toBe("rodando");
    expect((db.importacoes.get(IMP)!.cursor as { indiceConversa: number }).indiceConversa).toBe(100);

    let last = r;
    for (let i = 0; i < 10 && last.status === "rodando"; i++) {
      last = await rodarUmaRodada(db.admin as never, IMP, { conversas: 3, mensagens: 300, chamadas: 2 });
    }
    expect(last.status).toBe("concluida");
    expect(db.messages).toHaveLength(0);
  });

  it("default call ceiling is 20", async () => {
    channel.maxPorPagina = 1;
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, { conversas: 100, mensagens: 10_000 });
    expect(channel.chamadas.length).toBeLessThanOrEqual(20);
    channel.chamadas = [];
    channel.mensagens[TEL] = Array.from({ length: 40 }, (_, i) => ({
      id: `false_${TEL}_M${i}`, from: TEL, body: "x", timestamp: now - 2 * DAY + i,
    }));
    const db2 = databaseOfLie();
    newImport(db2);
    const r = await rodarUmaRodada(db2.admin as never, IMP);
    expect(channel.chamadas).toHaveLength(20);
    expect(r.status).toBe("rodando");
  });

  it("cancellation during the round is not overwritten", async () => {
    const db = databaseOfLie();
    newImport(db);
    channel.aoLerMensagens = () => {
      const l = db.importacoes.get(IMP)!;
      db.importacoes.set(IMP, { ...l, status: "cancelada" });
    };
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("cancelada");
    const imp = db.importacoes.get(IMP)!;
    expect(imp.status).toBe("cancelada");
    expect(imp.cursor).toEqual({});
    expect(imp.mensagens_gravadas).toBe(0);
  });
});


describe("runOneRound: scope, window and origin of drop (Spec 32)", () => {
  const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
  const RECORD_TEL = {
    id: "ct-ana",
    organization_id: ORG,
    phone_number: "+5511900000001",
    wa_lid: null,
    is_merged_into: null,
    is_anonymized: false,
  };

  it("so_crm: only the chat with token enters, and the token is never created (fn_upsert_wa_contact out)", async () => {
    const db = databaseOfLie();
    db.fichas.push(RECORD_TEL);
    newImport(db, { escopo: "so_crm" });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);

    expect(r.status).toBe("concluida");
    expect(new Set(db.messages.map((m) => m.external_id))).toEqual(new Set([`false_${TEL}_A1`, "A2"]));
    expect(db.rpcs.some((x) => x.fn === "fn_upsert_wa_contact")).toBe(false);
    const conversationsLocal = db.rpcs.filter((x) => x.fn === "fn_upsert_wa_conversation_importada");
    expect(conversationsLocal).toEqual([expect.objectContaining({ args: expect.objectContaining({ p_contact: "ct-ana" }) })]);

    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_ignoradas: 4, mensagens_gravadas: 2 });

  });

  it("so_crm: matches via the @lid in the form, and via the phone number provided in the message (remoteJidAlt)", async () => {
    const db = databaseOfLie();
    db.fichas.push({ id: "ct-lid", organization_id: ORG, phone_number: null, wa_lid: "111111111111111", is_merged_into: null, is_anonymized: false });
    newImport(db, { escopo: "so_crm" });
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(db.messages.map((m) => m.external_id)).toEqual([`false_${LID}_B1`, "B2"]);

    const db2 = databaseOfLie();
    db2.fichas.push({ id: "ct-alt", organization_id: ORG, phone_number: "+5511900000002", wa_lid: null, is_merged_into: null, is_anonymized: false });
    newImport(db2, { escopo: "so_crm" });
    await rodarUmaRodada(db2.admin as never, IMP, WITHOUT_CEILING);
    expect(db2.messages.map((m) => m.external_id)).toEqual([`false_${LID}_B1`, "B2"]);

  });

  it("so_crm: merged, anonymized record or from ANOTHER organization does not enter", async () => {
    const db = databaseOfLie();
    db.fichas.push(
      { id: "m", organization_id: ORG, phone_number: "+5511900000001", wa_lid: null, is_merged_into: "outra", is_anonymized: false },
      { id: "a", organization_id: ORG, phone_number: "+5511900000001", wa_lid: null, is_merged_into: null, is_anonymized: true },
      { id: "o", organization_id: "org-2", phone_number: "+5511900000001", wa_lid: null, is_merged_into: null, is_anonymized: false },
    );
    newImport(db, { escopo: "so_crm" });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("concluida");
    expect(db.messages).toHaveLength(0);
    expect(db.conversations.size).toBe(0);

  });

  it("so_crm: chat without a token does not use the conversation cap (the token enters in the 1st round)", async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ id: `${500 + i}@c.us`, ultimaEm: now - DAY }));
    channel.chats = [...ten, { id: TEL, ultimaEm: now - DAY }];
    channel.mensagens = Object.fromEntries([
      ...ten.map((c) => [c.id, [{ id: `false_${c.id}_X`, from: c.id, fromMe: false, body: "oi", timestamp: now - DAY }]]),
      [TEL, channel.mensagens[TEL]],
    ]);
    const db = databaseOfLie();
    db.fichas.push(RECORD_TEL);
    newImport(db, { escopo: "so_crm" });
    const r = await rodarUmaRodada(db.admin as never, IMP, { conversas: 1, mensagens: 300, chamadas: 1000 });

    expect(r.status).toBe("rodando");
    expect(db.messages.map((m) => m.external_id)).toContain(`false_${TEL}_A1`);

  });

  it("so_crm: error in file query ends the round in error, without creating anything (closed failure)", async () => {
    const db = databaseOfLie();
    db.falharNasFichas("fichas indisponiveis");
    newImport(db, { escopo: "so_crm" });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(db.importacoes.get(IMP)).toMatchObject({ status: "erro" });
    expect(String(db.importacoes.get(IMP)!.erro)).toContain("fichas_do_crm");
    expect(db.messages).toHaveLength(0);
    expect(db.rpcs.some((x) => x.fn === "fn_upsert_wa_contact")).toBe(false);

  });

  it("window with end: message from `ate` does not save, but the cursor advances through it", async () => {
    const db = databaseOfLie();
    newImport(db, { dias: null, desde: iso(now - 5 * DAY), ate: iso(now - 2 * DAY - 500) });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("concluida");
    expect(db.messages.map((m) => m.external_id).sort()).toEqual([`false_${TEL}_A1`, `false_${LID}_B1`, "B2"].sort());
    expect(db.importacoes.get(IMP)).toMatchObject({ mensagens_gravadas: 3, status: "concluida" });

  });

  it("origin of the fall: invokes the effects 1 time per new reception; sent and already existing do not call", async () => {
    const db = databaseOfLie();
    db.webhookAntesDoInsert({ organization_id: ORG, external_id: `false_${TEL}_A1` });
    newImport(db, { origem: "queda", dias: null, desde: iso(now - 5 * DAY), ate: iso(now + DAY) });
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);


    expect(espioes.recuperacao).toHaveBeenCalledTimes(1);
    expect(espioes.recuperacao).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: ORG,
        channelSessionId: SESSION,
        origem: "historico_queda",
        texto: "bom dia",
        enviadaEm: iso(now - 5 * DAY),
        previa: "bom dia",
      }),
    );
    expect(espioes.posEntrada).not.toHaveBeenCalled();

  });

  it("manual origin never recalls the effects of the fall, nor does it notify the Center", async () => {
    const db = databaseOfLie();
    newImport(db);
    await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(espioes.recuperacao).not.toHaveBeenCalled();
    expect(notices.cliente).not.toHaveBeenCalled();
    expect(notices.resumo).not.toHaveBeenCalled();
    expect(notices.fechar).not.toHaveBeenCalled();

  });

  it("end of fall completed: whoever was left without an answer (last 'in') goes to the Central; the summary comes out with the count", async () => {
    channel.mensagens = {
      [TEL]: [
        { id: `false_${TEL}_A1`, from: TEL, fromMe: false, body: "oi", timestamp: now - 3 * DAY, _data: { pushName: "Ana" } },
        { id: `true_${TEL}_A2`, from: "5511999999999@c.us", to: TEL, fromMe: true, body: "olá", timestamp: now - 2 * DAY },
      ],
      [LID]: [
        { id: `false_${LID}_B1`, from: LID, fromMe: false, body: "bom dia", timestamp: now - 5 * DAY, _data: { key: { remoteJidAlt: "5511900000002@s.whatsapp.net" } } },
        { id: `false_${LID}_B2`, from: LID, fromMe: false, body: "tudo bem?", timestamp: now - 4 * DAY, _data: { key: { remoteJidAlt: "5511900000002@s.whatsapp.net" } } },
      ],
    };
    const db = databaseOfLie();
    newImport(db, { origem: "queda", dias: null, desde: iso(now - 5 * DAY), ate: iso(now + DAY) });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("concluida");


    expect(notices.cliente).toHaveBeenCalledTimes(1);
    expect(notices.cliente).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: ORG, contactId: "ct-2" }));
    expect(notices.resumo).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ motivo: "concluida", mensagens: 4, conversas: 2, channelSessionId: SESSION }),
    );
    expect(notices.fechar).not.toHaveBeenCalled();
    expect(Object.keys((db.importacoes.get(IMP)!.cursor as { tocadas: object }).tocadas)).toHaveLength(2);

  });

  it("end of fall with nothing recorded: only closes the open summary, without customer notice", async () => {
    channel.mensagens = {};
    const db = databaseOfLie();
    newImport(db, { origem: "queda", dias: null, desde: iso(now - 5 * DAY), ate: iso(now + DAY) });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r).toEqual({ status: "concluida", gravadas: 0, existentes: 0 });
    expect(notices.fechar).toHaveBeenCalledTimes(1);
    expect(notices.resumo).not.toHaveBeenCalled();
    expect(notices.cliente).not.toHaveBeenCalled();

  });

  it("end of drop with error: the summary comes out with the reason 'error' and the error summarized (without the name of the provider)", async () => {
    channel.falha = "waha caiu no meio";
    const db = databaseOfLie();
    newImport(db, { origem: "queda", dias: null, desde: iso(now - 5 * DAY), ate: iso(now + DAY) });
    const r = await rodarUmaRodada(db.admin as never, IMP, WITHOUT_CEILING);
    expect(r.status).toBe("erro");
    expect(notices.resumo).toHaveBeenCalledWith(
      expect.anything(),

      expect.objectContaining({ motivo: "erro", erro: expect.stringContaining("canal caiu no meio") }),
    );
    expect(notices.cliente).not.toHaveBeenCalled();

  });
});
