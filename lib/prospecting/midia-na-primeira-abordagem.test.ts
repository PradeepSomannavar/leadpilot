import { beforeEach, describe, expect, it, vi } from "vitest";

const id = "10000000-0000-4000-8000-000000000001";
const CONVERSATION = id;
const PATH_OF_MEDIA = `${id}/templates/10000000-0000-4000-8000-0000000000aa/10000000-0000-4000-8000-0000000000bb.jpg`;
const URL_SIGNED = `https://supabase.local/storage/v1/object/sign/whatsapp-media/${PATH_OF_MEDIA}?token=abc`;

const state = {
  conversation: {
    status: "open",
    last_inbound_at: null as string | null,
    last_outbound_at: null as string | null,
    assigned_to_user_id: null as string | null,
    bot_silenced_until: null as string | null,
  },
};

type Sending = {
  conversation_id: string;
  type: string;
  body?: string;
  media_url?: string;
  media_mime?: string;
};
const sends: Sending[] = [];
const rowsById = new Map<string, { id: string; status: string }>();
const guardsInEntry = { chamadas: 0 };
const subscriptions: Array<{ bucket: string; caminho: string; validade: number }> = [];
let subscriptionFailure = false;
let failFirstBubble = false;
let styleOfAgent = { split_messages: true, split_max_chars: 60 };
let mediaToday = 0;
const sqls: Array<{ sql: string; params?: unknown[] }> = [];

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  audit: vi.fn(),
  boundary: vi.fn(),
  preflight: vi.fn(),
  authorize: vi.fn(),
  knobs: vi.fn(),
  open: vi.fn(),
  paradas: vi.fn(),
  prepare: vi.fn(),
  dayStart: vi.fn(),
}));

vi.mock("@/app/api/v1/messages/_handler", async () => {
  const { assertProspectingDelivery } =
    await vi.importActual<typeof import("@/lib/prospecting/guard")>("@/lib/prospecting/guard");
  return {
    sendMessageHandler: async (
      _supabase: unknown,
      ctx: { prospectingDelivery?: unknown; internalMessageId?: string },
      input: Sending,
    ) => {
      if (ctx.prospectingDelivery) {
        guardsInEntry.chamadas++;
        await assertProspectingDelivery(customerOfSupa() as never, ctx.prospectingDelivery as never);
      }
      if (ctx.internalMessageId && rowsById.has(ctx.internalMessageId))
        return rowsById.get(ctx.internalMessageId)!;
      if (failFirstBubble && sends.length === 0) {
        failFirstBubble = false;
        throw new Error("canal indisponível");
      }
      sends.push(input);
      state.conversation.last_outbound_at = new Date().toISOString();
      const row = { id: `balao-${sends.length}`, status: "sent" };
      if (ctx.internalMessageId) rowsById.set(ctx.internalMessageId, row);
      return row;
    },
  };
});
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: mocks.generate,
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({ llmEdgeConfigFromEnv: () => ({}) }));
vi.mock("@/lib/atendimento/origem", () => ({
  assertServiceBoundarySupabase: mocks.boundary,
  beginServiceAtOrigin: vi.fn(),
}));
vi.mock("@/lib/atendimento/fronteira", () => ({ parseServiceBoundary: (x: unknown) => x }));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ autorizarContatoParaIA: mocks.authorize }));
vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decidirPreGoLiveDoCanalViaSupabase: mocks.preflight,
}));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: mocks.knobs,
  loadPacingState: vi.fn().mockResolvedValue({ sentToday: 0 }),
  recordSend: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/agent-engine/pacing/engine", () => ({
  janelaDeEnvioAberta: mocks.open,
  dayStartInTz: mocks.dayStart,
  janelaDeProspeccaoAberta: () => true,
  proximaAberturaDaProspeccao: () => new Date(Date.now() + 3600000),
  decidePacing: () => ({ allow: true, waitMs: 0 }),
  proximaAberturaDaJanela: () => new Date(Date.now() + 3600000),
  warmupCapFor: (_age: number, steps: Array<{ minAgeDays: number; cap: number | null }>) => {
    let cap: number | null = steps[0]?.cap ?? null;
    for (const d of steps) if (_age >= d.minAgeDays) cap = d.cap;
    return cap;
  },
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/organizacao/operante", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organizacao/operante")>()),
  idsDeOrgsParadas: mocks.paradas,
}));
vi.mock("@/lib/prospecting/store", () => ({
  withProspectingLock: vi.fn(),
  synchronizeSearch: vi.fn(),
  validateConfig: vi.fn().mockResolvedValue(undefined),
  prepararCandidatoNoEnvio: mocks.prepare,
}));

import { withProspectingLock } from "@/lib/prospecting/store";
import type { Campaign } from "@/lib/prospecting/store";
import { tickProspecting } from "@/lib/prospecting/worker";
import {
  ABORDAGENS_COM_MIDIA_DESDE_SQL,
  TETO_DIARIO_DE_MIDIA_POR_NUMERO,
  classificarMidiaDaAbordagem,
  problemaNaMidiaDaAbordagem,
  TAMANHO_MAXIMO_DO_VIDEO,
  TETO_DE_LEGENDA,
  VALIDADE_DA_URL_DA_MIDIA_S,
} from "@/lib/prospecting/midia-da-abordagem";

function customerOfSupa() {
  const rowsLocal: Record<string, unknown> = {
    prospecting_candidates: {
      campaign_id: id,
      contact_id: id,
      status: "sending",
      conversation_id: CONVERSATION,
    },
    prospecting_campaigns: { status: "running" },
    contacts: {
      is_blocked: false,
      force_human: false,
      is_anonymized: false,
      source: "prospecting",
      consent: { legitimate_interest: { ref: "LIA-example" } },
    },
  };
  return {
    from(table: string) {
      const queryLocal = {
        select: () => queryLocal,
        eq: () => queryLocal,
        maybeSingle: async () => ({
          data: table === "conversations" ? state.conversation : (rowsLocal[table] ?? null),
          error: null,
        }),
      };
      return queryLocal;
    },
    storage: {
      from(bucket: string) {
        return {
          createSignedUrl: async (path: string, validity: number) => {
            subscriptions.push({ bucket, caminho: path, validade: validity });
            if (subscriptionFailure) return { data: null, error: { message: "Object not found" } };
            return { data: { signedUrl: URL_SIGNED }, error: null };
          },
        };
      },
    },
  };
}

const MEDIA = {
  storage_path: PATH_OF_MEDIA,
  media_mime: "image/jpeg",
  media_size_bytes: 320_000,
};

const configBase = {
  agent_id: id,
  channel_session_id: id,
  pipeline_id: id,
  stage_id: id,
  qualified_stage_id: "10000000-0000-4000-8000-000000000002",
  instruction: "Oferta definida pelo operador",
  qualification: "Necessidade confirmada pela pessoa",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "LIA-example",
};

function campaignLocal(withMedia: boolean): Campaign {
  return {
    id,
    organization_id: id,
    next_send_at: new Date(0),
    config: withMedia ? { ...configBase, midia_da_abordagem: MEDIA } : { ...configBase },
  } as Campaign;
}

const candidate = {
  id: "candidate",
  contact_id: id,
  conversation_id: CONVERSATION,
  message_id: "stable-message",
  phone: "+551****0000",
  service_boundary: { conversation_id: CONVERSATION },
  data: { name: "Example", socials: [] },
};

const textOfTemplate =
  "Olá! Somos a Acme e ajudamos lojas como a de vocês a vender mais.\n\n" +
  "Queria entender como vocês atendem hoje.";

function database(config: Campaign) {
  return {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      sqls.push({ sql, params });
      if (
        sql.startsWith(
          "select * from prospecting_campaigns where organization_id=$1 and status='running'",
        )
      )
        return { rows: [config] };
      if (
        sql.startsWith(
          "select * from prospecting_campaigns where organization_id=$1 and status='running' and id=$2",
        )
      )
        return { rows: [config] };
      if (sql === ABORDAGENS_COM_MIDIA_DESDE_SQL) return { rows: [{ n: mediaToday }] };
      if (sql.startsWith("select daily_message_limit"))
        return { rows: [{ daily_message_limit: 50 }] };
      if (sql.includes("count(*) filter"))
        return { rows: [{ campaign: 0, total: 0, retry_at: null, last_attempt: null }] };
      if (sql.startsWith("select * from prospecting_candidates")) return { rows: [candidate] };
      if (sql.startsWith("select locale from organizations"))
        return { rows: [{ locale: "pt-BR" }] };
      if (/^select (a\.)?published_version_id/.test(sql))
        return {
          rows: [
            {
              published_version_id: id,
              operation_revision: 1,
              ...styleOfAgent,
            },
          ],
        };
      return { rows: [] };
    }),
  };
}

async function runOTick(withMediaLocal: boolean) {
  const db = database(campaignLocal(withMediaLocal));
  (withProspectingLock as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (_pool: unknown, _org: unknown, fn: (d: unknown) => Promise<unknown>) => fn(db),
  );
  const pool = { query: vi.fn(async () => ({ rows: [{ organization_id: id }] })) };
  await tickProspecting(pool as never, customerOfSupa() as never);
  return db;
}

function sendsWithMedia(): Sending[] {
  return sends.filter((e) => e.media_url != null);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.conversation = {
    status: "open",
    last_inbound_at: null,
    last_outbound_at: null,
    assigned_to_user_id: null,
    bot_silenced_until: null,
  };
  sends.length = 0;
  rowsById.clear();
  subscriptions.length = 0;
  sqls.length = 0;
  guardsInEntry.chamadas = 0;
  subscriptionFailure = false;
  failFirstBubble = false;
  styleOfAgent = { split_messages: true, split_max_chars: 60 };
  mediaToday = 0;
  mocks.dayStart.mockReturnValue(new Date("2026-11-15T03:00:00.000Z"));
  mocks.knobs.mockResolvedValue({ knobs: {} });
  mocks.open.mockReturnValue(true);
  mocks.preflight.mockResolvedValue({ permite: true });
  mocks.boundary.mockResolvedValue(undefined);
  mocks.authorize.mockResolvedValue({ ok: true });
  mocks.paradas.mockResolvedValue([]);
  mocks.generate.mockResolvedValue({ ok: true, texto: textOfTemplate });
});

describe("Campaign WITH media attaches the file to first outreach", () => {
  it("Media sends ONCE in the SAME first-bubble message without changing outreach", async () => {
    await runOTick(true);

    expect(subscriptions).toEqual([
      { bucket: "whatsapp-media", caminho: PATH_OF_MEDIA, validade: VALIDADE_DA_URL_DA_MIDIA_S },
    ]);

    expect(sends).toHaveLength(3);
    expect(sends[0]).toMatchObject({
      type: "image",
      media_url: URL_SIGNED,
      media_mime: "image/jpeg",
    });
    expect(sends[0]!.body, "a legenda não levou o texto da 1ª bolha").toBeTruthy();
    expect(sends[0]!.body, "a saída não está na legenda").toContain("reply PARAR");
    for (const next of sends.slice(1)) {
      expect(next.type).toBe("text");
      expect(next.media_url).toBeUndefined();
    }
    expect(sendsWithMedia()).toHaveLength(1);

    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "prospecting.approach_sent",
      metadata: { media_type: "image", sent: true },
    });
  });

  it("Splits captions exceeding platform limits instead of truncating file text", async () => {
    styleOfAgent = { split_messages: true, split_max_chars: 4000 };
    mocks.generate.mockResolvedValue({ ok: true, texto: "palavra ".repeat(220).trim() });

    await runOTick(true);

    expect(sends[0]!.type).toBe("image");
    expect(sends[0]!.body!.length).toBeLessThanOrEqual(TETO_DE_LEGENDA);
    const textDelivered = sends.map((e) => e.body ?? "").join(" ");
    expect(textDelivered.match(/palavra/g)).toHaveLength(220);
  });

  it("Missing configured Storage media REJECTS outreach rather than sending text alone", async () => {
    subscriptionFailure = true;

    await runOTick(true);

    expect(sends).toHaveLength(0);
    const failed = sqls.find((q) => q.sql.includes("set status='failed',error=$3"));
    expect(failed?.params?.[2], "o motivo da recusa não chegou ao candidato").toContain(
      "isn't in this installation's Storage",
    );
  });
});

describe("Daily media limit per number (doc 358 › 2A)", () => {
  it("Default limit is 30 media outreach messages per number per day", () => {
    expect(TETO_DIARIO_DE_MIDIA_POR_NUMERO).toBe(30);
  });

  it("Below the limit, sends media and counts the NUMBER since local day start", async () => {
    mediaToday = TETO_DIARIO_DE_MIDIA_POR_NUMERO - 1;
    mocks.knobs.mockResolvedValue({ knobs: { timezone: "America/Sao_Paulo" } });

    await runOTick(true);

    expect(sendsWithMedia()).toHaveLength(1);
    expect(sends[0]!.type).toBe("image");
    expect(mocks.dayStart).toHaveBeenCalledWith(expect.any(Date), "America/Sao_Paulo");
    const count = sqls.find((q) => q.sql === ABORDAGENS_COM_MIDIA_DESDE_SQL);
    expect(count?.params).toEqual([id, id, new Date("2026-11-15T03:00:00.000Z")]);
    const metadata = (mocks.audit.mock.calls[0]?.[0] as { metadata: Record<string, unknown> })
      .metadata;
    expect(metadata).not.toHaveProperty("media_omitted");
  });

  it("At the limit, sends text only, continues the campaign and records why", async () => {
    mediaToday = TETO_DIARIO_DE_MIDIA_POR_NUMERO;

    await runOTick(true);

    expect(subscriptions).toHaveLength(0);
    expect(sendsWithMedia()).toHaveLength(0);
    expect(sends.length).toBeGreaterThan(0);
    for (const sending of sends) expect(sending.type).toBe("text");
    expect(sends[0]!.body, "a saída não está na 1ª bolha").toContain("reply PARAR");
    expect(sqls.some((q) => q.sql.includes("set status='failed',error=$3"))).toBe(false);
    expect(sqls.some((q) => q.sql.includes("status='paused'"))).toBe(false);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "prospecting.approach_sent",
      metadata: { sent: true, media_omitted: "teto_diario_por_numero", media_daily_cap: 30 },
    });
  });

  it("A campaign without media does not query counts", async () => {
    await runOTick(false);
    expect(sqls.some((q) => q.sql === ABORDAGENS_COM_MIDIA_DESDE_SQL)).toBe(false);
  });
});

describe("Campaign WITHOUT media remains unchanged", () => {
  it("Bubbles send as text without files or Storage reads", async () => {
    await runOTick(false);

    expect(subscriptions).toHaveLength(0);
    expect(sends).toHaveLength(3);
    for (const sendingLocal of sends) {
      expect(sendingLocal.type).toBe("text");
      expect(sendingLocal.media_url).toBeUndefined();
    }
    expect(sends[0]!.body, "a saída não está na 1ª bolha").toContain("reply PARAR");
    const metadata = (mocks.audit.mock.calls[0]?.[0] as { metadata: Record<string, unknown> })
      .metadata;
    expect(metadata).not.toHaveProperty("media_type");
  });
});

describe("Retry never sends media twice", () => {
  it("An already stored first bubble with the SAME ID returns its row without resending", async () => {
    await runOTick(true);
    expect(sendsWithMedia()).toHaveLength(1);

    state.conversation.last_outbound_at = null;
    await runOTick(true);

    expect(sendsWithMedia()).toHaveLength(1);
  });

  it("After a failed unsent first attempt, retry sends the file ONCE", async () => {
    failFirstBubble = true;
    await runOTick(true);
    expect(sends).toHaveLength(0);

    state.conversation.last_outbound_at = null;
    await runOTick(true);

    expect(sendsWithMedia()).toHaveLength(1);
    expect(sends[0]!.type).toBe("image");
  });
});

describe("Outreach media rules: type and size", () => {
  it("Accepts images, video and PDF within type limits", () => {
    expect(
      classificarMidiaDaAbordagem({ media_mime: "image/png", media_size_bytes: 200_000 }),
    ).toEqual({
      ok: true,
      tipo: "image",
      mime: "image/png",
    });
    expect(
      classificarMidiaDaAbordagem({ media_mime: "video/mp4", media_size_bytes: 3_000_000 }),
    ).toMatchObject({
      tipo: "video",
    });
    expect(
      classificarMidiaDaAbordagem({
        media_mime: "application/pdf;charset=binary",
        media_size_bytes: 900_000,
      }),
    ).toMatchObject({ ok: true, tipo: "document", mime: "application/pdf" });
  });

  it("Rejects audio, non-PDF documents and unknown types", () => {
    for (const mime of ["audio/ogg", "application/zip", "text/plain", "image/bmp"]) {
      const classified = classificarMidiaDaAbordagem({
        media_mime: mime,
        media_size_bytes: 1_000,
      });
      expect(classified.ok, `${mime} deveria ser recusado`).toBe(false);
      if (!classified.ok) expect(classified.motivo).toMatch(/imagem|vídeo|PDF/);
    }
  });

  it("Rejects above each type limit; video and image limits differ", () => {
    expect(
      problemaNaMidiaDaAbordagem({ media_mime: "image/jpeg", media_size_bytes: 6 * 1024 * 1024 }),
    ).toContain("5 MB");
    expect(
      problemaNaMidiaDaAbordagem({
        media_mime: "video/mp4",
        media_size_bytes: TAMANHO_MAXIMO_DO_VIDEO - 1,
      }),
    ).toBeNull();
    expect(
      problemaNaMidiaDaAbordagem({
        media_mime: "video/mp4",
        media_size_bytes: TAMANHO_MAXIMO_DO_VIDEO + 1,
      }),
    ).toContain("16 MB");
  });
});
