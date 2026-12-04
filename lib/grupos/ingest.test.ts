import { describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

import { criarIngestDeGrupoDb, gravarMensagemDeGrupo, type EntradaDeGrupo, type IngestDeGrupoDb } from "./ingest";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const input = (o: Partial<EntradaDeGrupo> = {}): EntradaDeGrupo => ({
  organizationId: ORG, channelSessionId: SESS, groupChatId: "1@g.us", direction: "inbound",
  externalId: "ext-1", type: "text", body: "oi", mediaUrl: null, mediaMime: null,
  sentAt: "2026-09-23T12:00:00.000Z", remetente: { name: "Maria", phone: "+5521999990000", lid: null }, rawType: "chat", ...o,
});
function db(
  group: Awaited<ReturnType<IngestDeGrupoDb["grupoLigado"]>>,
  dup = false,
  messageId = "m1",
) {
  return {
    grupoLigado: vi.fn<IngestDeGrupoDb["grupoLigado"]>(async () => group),
    criarContatoDoGrupo: vi.fn<IngestDeGrupoDb["criarContatoDoGrupo"]>(async () => "contato-g"),
    criarConversaDoGrupo: vi.fn<IngestDeGrupoDb["criarConversaDoGrupo"]>(async () => "conversa-g"),
    vincular: vi.fn<IngestDeGrupoDb["vincular"]>(async () => {}),
    inserirMensagem: vi.fn<IngestDeGrupoDb["inserirMensagem"]>(async () =>
      dup ? { status: "duplicada", messageId: null } : { status: "ok", messageId },
    ),
    marcarConversa: vi.fn<IngestDeGrupoDb["marcarConversa"]>(async () => {}),
    reabrirSeFechada: vi.fn<IngestDeGrupoDb["reabrirSeFechada"]>(async () => {}),
    pedirDespachoDeIa: vi.fn<IngestDeGrupoDb["pedirDespachoDeIa"]>(async () => {}),


    rotulosDasMencoes: vi.fn<IngestDeGrupoDb["rotulosDasMencoes"]>(async (_org, mentionsLocal) =>
      mentionsLocal.map((m) =>
        m.lid === "75235009282237" ? { ...m, name: "Maria Exemplo" } : m,
      ),
    ),
  } satisfies IngestDeGrupoDb;
}
const enabled = (extra: Partial<NonNullable<Awaited<ReturnType<IngestDeGrupoDb["grupoLigado"]>>>> = {}) => ({
  id: "g1",
  subject: "A",
  contactId: "c",
  conversationId: "v",
  iaResponde: false,
  ...extra,
});

describe("gravarMensagemDeGrupo", () => {
  it("disabled groups discard without writes", async () => {
    const d = db(null);
    await expect(gravarMensagemDeGrupo(d, input())).resolves.toBe("grupo_desligado");
    expect(d.inserirMensagem).not.toHaveBeenCalled();
    expect(d.criarContatoDoGrupo).not.toHaveBeenCalled();
  });
  it("first enabled-group messages create group contact/conversation with sender", async () => {
    const d = db(enabled({ subject: "Cliente A", contactId: null, conversationId: null }));
    await expect(gravarMensagemDeGrupo(d, input())).resolves.toBe("gravada");
    expect(d.criarContatoDoGrupo).toHaveBeenCalledWith(ORG, "1@g.us", "Cliente A");

    expect(d.criarConversaDoGrupo).toHaveBeenCalledWith(
      ORG,
      SESS,
      "contato-g",
      "1@g.us",
      "2026-09-23T12:00:00.000Z",
    );
    expect(d.vincular).toHaveBeenCalledWith(ORG, "g1", "contato-g", "conversa-g");
    const row = d.inserirMensagem.mock.calls[0]![0];
    expect(row).toMatchObject({
      organization_id: ORG, conversation_id: "conversa-g", contact_id: "contato-g", direction: "inbound", external_id: "ext-1",
      metadata: { raw_type: "chat", group_sender: { name: "Maria", phone: "+5521999990000", lid: null } },
    });
  });
  it("linked groups reuse contact and conversation", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(d, input());
    expect(d.criarContatoDoGrupo).not.toHaveBeenCalled();
    expect(d.inserirMensagem.mock.calls[0]![0]).toMatchObject({ conversation_id: "v", contact_id: "c" });
  });
  it("repeated external_id messages do not duplicate", async () => {
    const d = db(enabled(), true);
    await expect(gravarMensagemDeGrupo(d, input())).resolves.toBe("duplicada");
    expect(d.marcarConversa).not.toHaveBeenCalled();
  });
  it("phone-originated messages enter outbound without sender", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(d, input({ direction: "outbound", remetente: null }));
    expect(d.inserirMensagem.mock.calls[0]![0]).toMatchObject({ direction: "outbound", sent_via: "external_device" });
    expect((d.inserirMensagem.mock.calls[0]![0]!.metadata as Record<string, unknown>).group_sender).toBeUndefined();
  });

  it("mention metadata stores resolved lists while BODY remains raw", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(
      d,
      input({ body: "oi @75235009282237", mencoes: [{ lid: "75235009282237", phone: null, name: null }] }),
    );
    const row = d.inserirMensagem.mock.calls[0]![0]!;
    expect(row.body).toBe("oi @75235009282237");
    expect((row.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: "75235009282237", phone: null, name: "Maria Exemplo" },
    ]);
  });

  it("unknown mentions retain unnamed metadata and unchanged text", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(
      d,
      input({ body: "oi @99887766554433", mencoes: [{ lid: "99887766554433", phone: null, name: null }] }),
    );
    expect((d.inserirMensagem.mock.calls[0]![0]!.metadata as Record<string, unknown>).mentions).toEqual([
      { lid: "99887766554433", phone: null, name: null },
    ]);
  });

  it("CONTROL: mentionless messages preserve metadata and skip contact queries", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(d, input({ body: "bom dia, grupo" }));
    expect(d.rotulosDasMencoes).not.toHaveBeenCalled();

    expect(d.inserirMensagem.mock.calls[0]![0]!.metadata).toEqual({
      raw_type: "chat",
      group_sender: { name: "Maria", phone: "+5521999990000", lid: null },
    });
  });

  it("messages without text or media are ignored", async () => {
    const d = db(enabled());
    await expect(gravarMensagemDeGrupo(d, input({ body: null }))).resolves.toBe("vazia");
  });

  it("stamps direction and media preview when text is absent", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(d, input({ body: null, type: "image", mediaUrl: "https://x/y.jpg" }));
    expect(d.marcarConversa).toHaveBeenCalledWith(ORG, "v", "Image", "2026-09-23T12:00:00.000Z", "inbound");
  });

  it("group vCards preview card names like individual conversations (#2742)", async () => {
    const d = db(enabled());
    const card = "BEGIN:VCARD\nVERSION:3.0\nFN:Maria Silva\nEND:VCARD";
    await gravarMensagemDeGrupo(d, input({ type: "contact", body: card, rawType: "vcard" }));
    expect(d.marcarConversa).toHaveBeenCalledWith(
      ORG,
      "v",
      "Contato: Maria Silva",
      "2026-09-23T12:00:00.000Z",
      "inbound",
    );
  });

  it("#3566: list previews show mentioned NAME while body stays raw", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(
      d,
      input({
        body: "oi @75235009282237, pode vir?",
        mencoes: [{ name: null, phone: null, lid: "75235009282237" }],
      }),
    );
    expect(d.marcarConversa).toHaveBeenCalledWith(
      ORG,
      "v",
      "oi @Maria Exemplo, pode vir?",
      "2026-09-23T12:00:00.000Z",
      "inbound",
    );

    expect(d.inserirMensagem.mock.calls[0]![0]!.body).toBe("oi @75235009282237, pode vir?");
  });

  it("#3566: unknown CRM mentions retain number, never empty or @undefined", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(
      d,
      input({
        body: "oi @99887766554433",
        mencoes: [{ name: null, phone: null, lid: "99887766554433" }],
      }),
    );
    expect(d.marcarConversa).toHaveBeenCalledWith(
      ORG,
      "v",
      "oi @99887766554433",
      "2026-09-23T12:00:00.000Z",
      "inbound",
    );
  });

  it("#3566: mentionless previews remain byte-identical without contact reads", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(d, input({ body: "bom dia a todos" }));
    expect(d.marcarConversa).toHaveBeenCalledWith(
      ORG,
      "v",
      "bom dia a todos",
      "2026-09-23T12:00:00.000Z",
      "inbound",
    );
    expect(d.rotulosDasMencoes).not.toHaveBeenCalled();
  });

  it("announced media without URLs enters like individual conversations", async () => {
    const d = db(enabled());
    await expect(
      gravarMensagemDeGrupo(d, input({ body: null, type: "image", mediaUrl: null, temMidia: true })),
    ).resolves.toBe("gravada");
  });

  it("I2: RECEIVED messages reopen closed group conversations before stamping", async () => {
    const d = db(enabled());
    await gravarMensagemDeGrupo(d, input());


    expect(d.reabrirSeFechada).toHaveBeenCalledWith(ORG, "v", "m1", "2026-09-23T12:00:00.000Z");
    expect(d.reabrirSeFechada.mock.invocationCallOrder[0]).toBeLessThan(d.marcarConversa.mock.invocationCallOrder[0]!);
  });

  it("I2: phone-sent and duplicate messages do NOT reopen", async () => {
    const echo = db(enabled());
    await gravarMensagemDeGrupo(echo, input({ direction: "outbound", remetente: null }));
    expect(echo.reabrirSeFechada).not.toHaveBeenCalled();
    const dup = db(enabled(), true);
    await gravarMensagemDeGrupo(dup, input());
    expect(dup.reabrirSeFechada).not.toHaveBeenCalled();
  });

  it("malformed senders do not crash messages; omits group_sender", async () => {
    const d = db(enabled());
    await expect(
      gravarMensagemDeGrupo(d, input({ remetente: { name: "M", phone: "lixo", lid: null } })),
    ).resolves.toBe("gravada");
    expect((d.inserirMensagem.mock.calls[0]![0]!.metadata as Record<string, unknown>).group_sender).toBeUndefined();
  });

  it("#2729: AI-enabled groups request turns after conversation stamping", async () => {
    const d = db(enabled({ iaResponde: true }));
    await expect(gravarMensagemDeGrupo(d, input())).resolves.toBe("gravada");
    expect(d.pedirDespachoDeIa).toHaveBeenCalledWith({
      organizationId: ORG,
      conversationId: "v",
      contactId: "c",
      channelSessionId: SESS,
      messageId: "m1",
    });

    expect(d.pedirDespachoDeIa.mock.invocationCallOrder[0]).toBeGreaterThan(
      d.marcarConversa.mock.invocationCallOrder[0]!,
    );
  });

  it("#2729: default DISABLED; enabled groups without AI key request no turns", async () => {
    const withoutKey = db(enabled());
    await gravarMensagemDeGrupo(withoutKey, input());
    expect(withoutKey.pedirDespachoDeIa).not.toHaveBeenCalled();

    const keyDisabled = db(enabled({ iaResponde: false }));
    await gravarMensagemDeGrupo(keyDisabled, input());
    expect(keyDisabled.pedirDespachoDeIa).not.toHaveBeenCalled();


    const nullValue = db({ id: "g1", subject: "A", contactId: "c", conversationId: "v", iaResponde: null } as never);
    await gravarMensagemDeGrupo(nullValue, input());
    expect(nullValue.pedirDespachoDeIa).not.toHaveBeenCalled();
  });

  it("#2729: phone echoes and duplicates never request turns despite enabled key", async () => {
    const echoLocal1 = db(enabled({ iaResponde: true }));
    await gravarMensagemDeGrupo(echoLocal1, input({ direction: "outbound", remetente: null }));
    expect(echoLocal1.pedirDespachoDeIa).not.toHaveBeenCalled();

    const dup = db(enabled({ iaResponde: true }), true);
    await gravarMensagemDeGrupo(dup, input());
    expect(dup.pedirDespachoDeIa).not.toHaveBeenCalled();
  });
});

function adminOfFake(cfg: {
  insercao?: Record<string, { data: unknown; error: unknown }>;
  leitura?: Record<string, { data: unknown; error: unknown }>;

  rpc?: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
}) {
  const commands: Array<{ tabela: string; op: string; linha?: unknown; filtros: Array<[string, unknown]> }> = [];
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const from = (table: string) => {
    const cmd = { tabela: table, op: "select", linha: undefined as unknown, filtros: [] as Array<[string, unknown]> };
    commands.push(cmd);
    const end = async () =>
      cmd.op === "insert"
        ? (cfg.insercao?.[table] ?? { data: { id: `${table}-novo` }, error: null })
        : (cfg.leitura?.[table] ?? { data: null, error: null });
    const q = {
      select: () => q,
      insert: (rowLocal: unknown) => { cmd.op = "insert"; cmd.linha = rowLocal; return q; },
      update: (rowLocal2: unknown) => { cmd.op = "update"; cmd.linha = rowLocal2; return q; },
      eq: (c: string, v: unknown) => { cmd.filtros.push([c, v]); return q; },
      in: (c: string, v: unknown) => { cmd.filtros.push([c, v]); return q; },
      is: (c: string, v: unknown) => { cmd.filtros.push([c, v]); return q; },
      limit: () => q,
      single: end,
      maybeSingle: end,
      then: (ok: (v: unknown) => unknown) => end().then(ok),
    };
    return q;
  };
  const admin = {
    from,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      return cfg.rpc ? await cfg.rpc(fn, args) : { data: null, error: null };
    },
  };
  return { admin, comandos: commands, rpcs };
}

const DUP = { data: null, error: { code: "23505", message: "duplicate key" } };

describe("criarIngestDeGrupoDb — mention labels (#3566)", () => {
  it("resolves wa_lid and both phone spellings; unknown contacts remain unnamed", async () => {
    const { admin, comandos: commandsLocal } = adminOfFake({
      leitura: {
        contacts: {
          data: [

            { name: null, display_name: "Maria Exemplo", phone_number: "+5511999990000", wa_lid: "75235009282237" },

            { name: "João", display_name: null, phone_number: "+553198966398", wa_lid: null },
          ],
          error: null,
        },
      },
    });
    const r = await criarIngestDeGrupoDb(admin as never).rotulosDasMencoes(ORG, [
      { lid: "75235009282237", phone: null, name: null },
      { lid: null, phone: "+5531998966398", name: null },
      { lid: "11111111111111", phone: null, name: null },
    ]);
    expect(r).toEqual([
      { lid: "75235009282237", phone: null, name: "Maria Exemplo" },
      { lid: null, phone: "+5531998966398", name: "João" },
      { lid: "11111111111111", phone: null, name: null },
    ]);
    const reads = commandsLocal.filter((c) => c.tabela === "contacts" && c.op === "select");
    expect(reads.map((c) => c.filtros.find(([k]) => k === "wa_lid" || k === "phone_number"))).toEqual([
      ["wa_lid", ["75235009282237", "11111111111111"]],
      ["phone_number", ["+5531998966398", "+553198966398"]],
    ]);
    for (const c of reads) {
      expect(c.filtros).toContainEqual(["organization_id", ORG]);

      expect(c.filtros).toContainEqual(["is_merged_into", null]);
    }
  });

  it("failed reads retain unlabeled mentions without crashing", async () => {
    const { admin } = adminOfFake({ leitura: { contacts: { data: null, error: { message: "sem rede" } } } });
    await expect(
      criarIngestDeGrupoDb(admin as never).rotulosDasMencoes(ORG, [{ lid: "75235009282237", phone: null, name: null }]),
    ).resolves.toEqual([{ lid: "75235009282237", phone: null, name: null }]);
  });

  it("mentions without lid/phone incur no reads", async () => {
    const { admin, comandos: commandsLocal2 } = adminOfFake({});
    await expect(
      criarIngestDeGrupoDb(admin as never).rotulosDasMencoes(ORG, [{ lid: null, phone: null, name: null }]),
    ).resolves.toEqual([{ lid: null, phone: null, name: null }]);
    expect(commandsLocal2).toEqual([]);
  });
});

describe("criarIngestDeGrupoDb — concurrent new-group webhooks produce one contact", () => {
  it("contact INSERT 23505 rereads group contact created by competing webhook", async () => {
    const { admin, comandos: commandsLocal3 } = adminOfFake({
      insercao: { contacts: DUP },
      leitura: { contacts: { data: { id: "contato-do-outro" }, error: null } },
    });
    const id = await criarIngestDeGrupoDb(admin as never).criarContatoDoGrupo(ORG, "1@g.us", "Grupo A");
    expect(id).toBe("contato-do-outro");
    const reread = commandsLocal3.find((c) => c.tabela === "contacts" && c.op === "select")!;
    expect(reread.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["kind", "whatsapp_group"],
        ["source_metadata->>group_chat_id", "1@g.us"],
      ]),
    );
  });

  it("other contact errors propagate; 23505 without reread row also propagates", async () => {
    const other = adminOfFake({ insercao: { contacts: { data: null, error: { code: "42501", message: "x" } } } });
    await expect(criarIngestDeGrupoDb(other.admin as never).criarContatoDoGrupo(ORG, "1@g.us", null)).rejects.toBeTruthy();
    const empty = adminOfFake({ insercao: { contacts: DUP } });
    await expect(criarIngestDeGrupoDb(empty.admin as never).criarContatoDoGrupo(ORG, "1@g.us", null)).rejects.toBeTruthy();
  });

  it("new group contacts have group name and no phone", async () => {
    const { admin, comandos: commandsLocal4 } = adminOfFake({});
    await criarIngestDeGrupoDb(admin as never).criarContatoDoGrupo(ORG, "1@g.us", null);
    expect(commandsLocal4[0]!.linha).toMatchObject({
      organization_id: ORG, kind: "whatsapp_group", source_metadata: { group_chat_id: "1@g.us" },
    });
    expect((commandsLocal4[0]!.linha as Record<string, unknown>).phone_number).toBeUndefined();
  });

  it("conversation INSERT 23505 rereads using identical unique-key quartet", async () => {
    const { admin, comandos: commandsLocal5 } = adminOfFake({
      insercao: { conversations: DUP },
      leitura: { conversations: { data: { id: "conversa-do-outro" }, error: null } },
    });
    const id = await criarIngestDeGrupoDb(admin as never).criarConversaDoGrupo(ORG, SESS, "c1", "1@g.us", "2026-09-23T12:00:00.000Z");
    expect(id).toBe("conversa-do-outro");
    const rereadLocal = commandsLocal5.find((c) => c.tabela === "conversations" && c.op === "select")!;
    expect(rereadLocal.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["contact_id", "c1"],
        ["channel_session_id", SESS],
        ["group_chat_id", "1@g.us"],
      ]),
    );
  });

  it("grupoLigado sees only ENABLED organization/number groups", async () => {
    const { admin, comandos: commandsLocal6 } = adminOfFake({});
    await expect(criarIngestDeGrupoDb(admin as never).grupoLigado(ORG, SESS, "1@g.us")).resolves.toBeNull();
    expect(commandsLocal6[0]!.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["channel_session_id", SESS],
        ["group_chat_id", "1@g.us"],
        ["enabled", true],
      ]),
    );
  });

  it("media messages request persistence through shared individual-conversation events", async () => {
    const { admin, rpcs } = adminOfFake({ insercao: { messages: { data: { id: "m1" }, error: null } } });
    const r = await criarIngestDeGrupoDb(admin as never).inserirMensagem({
      organization_id: ORG, conversation_id: "v", media_url: "https://x/y.jpg",
    });
    expect(r).toMatchObject({ status: "ok", messageId: "m1" });
    expect(rpcs.find((c) => c.fn === "emit_event")?.args).toMatchObject({
      p_event_type: "media.persist_requested", p_entity_id: "m1", p_organization_id: ORG,
    });
  });

  it("duplicate messages never repeat media-persistence requests", async () => {
    const { admin, rpcs } = adminOfFake({ insercao: { messages: DUP } });
    const r = await criarIngestDeGrupoDb(admin as never).inserirMensagem({
      organization_id: ORG, conversation_id: "v", media_url: "https://x/y.jpg",
    });
    expect(r).toEqual({ status: "duplicada", messageId: null });
    expect(rpcs).toHaveLength(0);
  });

  it("I2: reopening targets only closed GROUP conversations in own organization", async () => {
    const { admin, comandos: commandsLocal7 } = adminOfFake({});
    await criarIngestDeGrupoDb(admin as never).reabrirSeFechada(ORG, "v");
    expect(commandsLocal7).toHaveLength(1);
    expect(commandsLocal7[0]).toMatchObject({ tabela: "conversations", op: "update", linha: expect.objectContaining({ status: "open" }) });
    expect(commandsLocal7[0]!.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["id", "v"],
        ["is_group", true],
        ["status", ["closed", "resolved", "archived"]],
      ]),
    );
  });


  it("#2729: group conversations initialize service_started_at for outbound history", async () => {
    const { admin, comandos: commandsLocal8 } = adminOfFake({});
    await criarIngestDeGrupoDb(admin as never).criarConversaDoGrupo(
      ORG,
      SESS,
      "c1",
      "1@g.us",
      "2026-09-23T12:00:00.000Z",
    );
    expect(commandsLocal8[0]!.linha).toMatchObject({
      is_group: true,
      service_started_at: "2026-09-23T12:00:00.000Z",
    });
  });

  it("#2729: reopening stamps inbound using NEW revision and episode date", async () => {
    const { admin, comandos: commandsLocal9 } = adminOfFake({
      leitura: { conversations: { data: { service_revision: 7 }, error: null } },
    });
    await criarIngestDeGrupoDb(admin as never).reabrirSeFechada(
      ORG,
      "v",
      "m1",
      "2026-09-23T12:00:00.000Z",
    );
    expect(commandsLocal9[0]!.linha).toMatchObject({
      status: "open",
      service_started_at: "2026-09-23T12:00:00.000Z",
    });
    const stamp = commandsLocal9.find((c) => c.tabela === "messages")!;
    expect(stamp.linha).toEqual({ service_revision: 7 });
    expect(stamp.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["conversation_id", "v"],
        ["id", "m1"],
        ["direction", "inbound"],
        ["service_revision", null],
      ]),
    );
  });

  it("#2729: already-open conversations do not restamp messages", async () => {
    const { admin, comandos: commandsLocal10 } = adminOfFake({
      leitura: { conversations: { data: null, error: null } },
    });
    await criarIngestDeGrupoDb(admin as never).reabrirSeFechada(ORG, "v", "m1", "2026-09-23T12:00:00.000Z");
    expect(commandsLocal10.filter((c) => c.tabela === "messages")).toHaveLength(0);
  });

  it("conversation stamping uses shared fn_mark_conversation_message", async () => {
    const { admin, rpcs } = adminOfFake({});
    await criarIngestDeGrupoDb(admin as never).marcarConversa(ORG, "v", "oi", "2026-09-23T12:00:00.000Z", "outbound");
    expect(rpcs[0]).toMatchObject({
      fn: "fn_mark_conversation_message",
      args: { p_conv: "v", p_direction: "outbound", p_preview: "oi", p_at: "2026-09-23T12:00:00.000Z" },
    });
  });


  it("#2729: grupoLigado returns AI key and SELECT includes column", async () => {
    const { admin, comandos: commandsLocal11 } = adminOfFake({
      leitura: { channel_session_groups: { data: { id: "g1", subject: "A", contact_id: "c", conversation_id: "v", ia_responde: true }, error: null } },
    });
    await expect(criarIngestDeGrupoDb(admin as never).grupoLigado(ORG, SESS, "1@g.us")).resolves.toEqual({
      id: "g1",
      subject: "A",
      contactId: "c",
      conversationId: "v",
      iaResponde: true,
    });
    expect(commandsLocal11[0]!.filtros).toEqual(expect.arrayContaining([["enabled", true]]));
  });

  it("#2729: turn requests use SAME individual-conversation event and contain failures", async () => {
    const ok = adminOfFake({});
    await criarIngestDeGrupoDb(ok.admin as never).pedirDespachoDeIa({
      organizationId: ORG,
      conversationId: "v",
      contactId: "c",
      channelSessionId: SESS,
      messageId: "m1",
    });
    expect(ok.rpcs[0]).toMatchObject({
      fn: "emit_event",
      args: {
        p_event_type: "ai_agent.dispatch_requested",
        p_entity_kind: "message",
        p_entity_id: "m1",
        p_organization_id: ORG,
        p_payload: {
          organization_id: ORG,
          conversation_id: "v",
          contact_id: "c",
          channel_session_id: SESS,
          inbound_message_id: "m1",
        },
      },
    });



    const notice = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const rejected = adminOfFake({
      rpc: async () => ({ data: null, error: { message: "permission denied" } }),
    });
    await expect(
      criarIngestDeGrupoDb(rejected.admin as never).pedirDespachoDeIa({
        organizationId: ORG,
        conversationId: "v",
        contactId: "c",
        channelSessionId: SESS,
        messageId: "m1",
      }),
    ).resolves.toBeUndefined();
    expect(notice).toHaveBeenCalled();
    notice.mockRestore();
  });
});
