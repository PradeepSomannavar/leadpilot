import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  contato: vi.fn(),
  negocio: vi.fn(),
  fronteira: vi.fn(),
  aviso: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/app/api/v1/contacts/_handler", () => ({ createContactHandler: m.contato }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: m.negocio }));
vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: m.fronteira,
  assertServiceBoundarySupabase: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: m.aviso, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  campaignConfigSchema,
  etiquetasDoNicho,
  problemaNasEtiquetas,
  prospectingInputSchema,
} from "@/lib/prospecting/schema";
import {
  AJUSTE_DE_ETIQUETAS_SQL,
  adjustTags,
  criarPegadaDoCandidato,
  type Candidate,
} from "@/lib/prospecting/store";

const ORG = "0c110000-0000-4000-8000-000000000001";
const CAMPAIGN = "0c110000-1111-4000-8000-000000000001";
const CONTACT_NEW = "0c110000-2222-4000-8000-000000000001";
const CONTACT_OF_CAMPAIGN = "0c110000-2222-4000-8000-000000000009";
const DEAL = "0c110000-3333-4000-8000-000000000001";
const CONVERSATION = "0c110000-4444-4000-8000-000000000001";
const uuid = (n: number) => `0c110000-5555-4000-8000-${String(n).padStart(12, "0")}`;

const baseConfig = {
  agent_id: uuid(1),
  channel_session_id: uuid(2),
  pipeline_id: uuid(3),
  stage_id: uuid(4),
  qualified_stage_id: uuid(5),
  instruction: "Vender consultoria para clínicas.",
  qualification: "Confirmou a necessidade e a decisão.",
  legal_basis_ref: "LIA-teste",
};

const campaign = { id: CAMPAIGN, name: "Clínicas de Sorocaba" };

const candidate = (extra: Record<string, unknown> = {}) =>
  ({
    id: uuid(100),
    organization_id: ORG,
    campaign_id: CAMPAIGN,
    data: { name: "Clínica Sol", key: "place-1", maps_url: null, socials: [] },
    status: "new",
    selected: true,
    phone: "+5511999990001",
    contact_id: null,
    lead_id: null,
    conversation_id: null,
    service_boundary: null,
    message_id: uuid(200),
    ...extra,
  }) as unknown as Candidate;


function adminFalse(answer: (name: string) => { data?: unknown; error?: { message: string } | null } = () => ({ data: null, error: null })) {
  const calls: { nome: string; args: Record<string, unknown> }[] = [];
  const admin = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ nome: name, args });
      return answer(name);
    }),
  };
  return { admin: admin as never, chamadas: calls };
}


function databaseFalse() {
  const calls: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes("from crm_leads where")) return { rows: [] };
      if (sql.includes("returning *"))
        return {
          rows: [
            { ...candidate(), status: "queued", contact_id: CONTACT_NEW, lead_id: DEAL, conversation_id: CONVERSATION },
          ],
        };
      return { rows: [] };
    }),
  };
  return { db: db as never, chamadas: calls };
}

const withLabels = (contact_tags: string[]) =>
  campaignConfigSchema.parse({ ...baseConfig, contact_tags });
const withoutLabels = campaignConfigSchema.parse(baseConfig);

beforeEach(() => {
  vi.clearAllMocks();
  m.contato.mockResolvedValue({ contact: { id: CONTACT_NEW } });
  m.negocio.mockResolvedValue({ id: DEAL });
  m.fronteira.mockResolvedValue({ conversation_id: CONVERSATION });
});

describe("the configuration accepts the tags without changing the campaign that already exists", () => {
  it("without `contact_tags` the configuration comes out without the key: it is the same as before this spec", () => {
    expect("contact_tags" in withoutLabels).toBe(false);
    expect(JSON.stringify(withoutLabels)).not.toContain("contact_tags");
  });

  it("normalizes how CRM stores: lower case, no space, no repeat", () => {
    expect(withLabels([" Estetica ", "estetica", "VIP"]).contact_tags).toEqual(["estetica", "vip"]);
  });

  it("accept up to 5 and refuse the sixth", () => {
    expect(withLabels(["a", "b", "c", "d", "e"]).contact_tags).toHaveLength(5);
    expect(
      campaignConfigSchema.safeParse({
        ...baseConfig,
        contact_tags: ["a", "b", "c", "d", "e", "f"],
      }).success,
    ).toBe(false);
  });

  it("empty list (or just spaces) becomes empty list, without error", () => {
    expect(withLabels([]).contact_tags).toEqual([]);
    expect(withLabels(["   "]).contact_tags).toEqual([]);
  });
});

describe("label field warns instead of cutting", () => {
  it("up to 5 labels, and repeated does not count", () => {
    expect(problemaNasEtiquetas("a, b, c, d, e")).toBeNull();
    expect(problemaNasEtiquetas("a, b, c, d, e, A")).toBeNull();
    expect(problemaNasEtiquetas("")).toBeNull();
  });

  it("the sixth is rejected, not discarded", () => {
    expect(problemaNasEtiquetas("a, b, c, d, e, f")).toBe("demais");
  });

  it("label with more than 40 characters is rejected, not shortened", () => {
    expect(problemaNasEtiquetas("x".repeat(40))).toBeNull();
    expect(problemaNasEtiquetas(`a, ${"x".repeat(41)}`)).toBe("longa");
  });
});

describe("the niche only fills in the field when it fits, because no one typed it there", () => {
  it("niche that fits becomes a label per part, in the form of CRM", () => {
    expect(etiquetasDoNicho("Estetica, Odonto")).toEqual(["estetica", "odonto"]);
    expect(etiquetasDoNicho("")).toEqual([]);
  });

  it("niche with parts above 40 characters does not fill: cut tag never matches the skill", () => {
    expect(etiquetasDoNicho("clinicas de estetica e harmonizacao facial em sorocaba")).toEqual([]);
    expect(etiquetasDoNicho("x".repeat(40))).toEqual(["x".repeat(40)]);
  });

  it("niche with six parts does not fill: invalid list would arrest the Start", () => {
    expect(etiquetasDoNicho("a, b, c, d, e, f")).toEqual([]);
    expect(etiquetasDoNicho("a, b, c, d, e")).toHaveLength(5);
  });
});

describe("createPegadaDoCandidato puts the labels on the contact before sending", () => {
  const JOIN = "fn_contato_adicionar_etiquetas";

  it("NEW contact: the merge runs on the newly created contact with the campaign list", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse((name) =>
      name === JOIN
        ? { data: { tags: ["estetica"], adicionadas: ["estetica"] }, error: null }
        : { data: null, error: null },
    );
    await criarPegadaDoCandidato(db, admin, ORG, campaign, withLabels(["estetica"]), candidate(), null);
    const join = calls.find((c) => c.nome === JOIN);
    expect(join?.args).toEqual({ p_org: ORG, p_contato: CONTACT_NEW, p_etiquetas: ["estetica"] });

    const joinIn = (admin as unknown as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.invocationCallOrder[0]!;
    expect(joinIn).toBeLessThan(m.fronteira.mock.invocationCallOrder[0]!);
  });

  it("REUSED contact (created by this campaign before): the junction runs on it, without creating another", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse((name) =>
      name === JOIN
        ? { data: { tags: ["estetica"], adicionadas: ["estetica"] }, error: null }
        : { data: null, error: null },
    );
    await criarPegadaDoCandidato(
      db,
      admin,
      ORG,
      campaign,
      withLabels(["estetica"]),
      candidate(),
      CONTACT_OF_CAMPAIGN,
    );
    expect(m.contato).not.toHaveBeenCalled();
    expect(calls.find((c) => c.nome === JOIN)?.args).toMatchObject({
      p_contato: CONTACT_OF_CAMPAIGN,
    });
  });

  it("without `contact_tags` the join function is NOT called and no events exit", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse();
    await criarPegadaDoCandidato(db, admin, ORG, campaign, withoutLabels, candidate(), null);
    expect(calls.some((c) => c.nome === JOIN)).toBe(false);
    expect(calls.some((c) => c.nome === "emit_event")).toBe(false);
  });

  it("empty list also does not call the join (the database function refuses empty list)", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse();
    await criarPegadaDoCandidato(db, admin, ORG, campaign, withLabels([]), candidate(), null);
    expect(calls.some((c) => c.nome === JOIN)).toBe(false);
  });

  it("NEW tag in the contact: announces `contact.tag_added` with what you entered, like the add_tag action", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse((name) =>
      name === JOIN
        ? { data: { tags: ["estetica"], adicionadas: ["estetica"] }, error: null }
        : { data: null, error: null },
    );
    await criarPegadaDoCandidato(db, admin, ORG, campaign, withLabels(["estetica"]), candidate(), null);
    const event = calls.find((c) => c.nome === "emit_event");
    expect(event?.args).toMatchObject({
      p_event_type: "contact.tag_added",
      p_entity_kind: "contact",
      p_entity_id: CONTACT_NEW,
      p_organization_id: ORG,
      p_payload: { added_tags: ["estetica"], tags: ["estetica"], service_origin: null },
    });


    expect(event?.args.p_payload).toHaveProperty("service_origin", null);
  });

  it("label that the contact ALREADY had: junction replies added empty and there is no event", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse((name) =>
      name === JOIN
        ? { data: { tags: ["estetica"], adicionadas: [] }, error: null }
        : { data: null, error: null },
    );
    await criarPegadaDoCandidato(db, admin, ORG, campaign, withLabels(["estetica"]), candidate(), null);
    expect(calls.some((c) => c.nome === "emit_event")).toBe(false);
  });

  it("junction failure: warning in the log and the company goes to the queue — the approach does not fail", async () => {
    const { db } = databaseFalse();
    const { admin } = adminFalse((name) =>
      name === JOIN ? { data: null, error: { message: "conexão caiu" } } : { data: null, error: null },
    );
    const pegada = await criarPegadaDoCandidato(
      db,
      admin,
      ORG,
      campaign,
      withLabels(["estetica"]),
      candidate(),
      null,
    );
    expect(pegada.status).toBe("queued");
    expect(m.aviso).toHaveBeenCalledTimes(1);
    expect(m.aviso.mock.calls[0]?.[1]).toMatchObject({ erro: "conexão caiu", contact_id: CONTACT_NEW });
  });
});

describe("the campaign card is born with the branch tags (#4586)", () => {
  const JOIN = "fn_contato_adicionar_etiquetas";

  it("campaign with niche tag: the card is created with the SAME tags as the contact", async () => {
    const { db } = databaseFalse();
    const { admin, chamadas: calls } = adminFalse((name) =>
      name === JOIN
        ? { data: { tags: ["estetica", "vip"], adicionadas: ["estetica", "vip"] }, error: null }
        : { data: null, error: null },
    );

    await criarPegadaDoCandidato(
      db,
      admin,
      ORG,
      campaign,
      withLabels(["Estetica", "vip", "estetica"]),
      candidate(),
      null,
    );
    expect(m.negocio).toHaveBeenCalledTimes(1);
    const created = m.negocio.mock.calls[0]?.[2] as { tags?: string[] };
    expect(created.tags).toEqual(["estetica", "vip"]);

    expect(calls.find((c) => c.nome === JOIN)?.args.p_etiquetas).toEqual(["estetica", "vip"]);
  });

  it("campaign without tag: the card is born with an empty list, as before this correction", async () => {
    const { db } = databaseFalse();
    const { admin } = adminFalse();
    await criarPegadaDoCandidato(db, admin, ORG, campaign, withoutLabels, candidate(), null);
    expect(m.negocio).toHaveBeenCalledTimes(1);
    const created = m.negocio.mock.calls[0]?.[2] as { tags?: string[] };
    expect(created.tags).toEqual([]);
  });

  it("resend to the same contact: the card is reused, so the label does not duplicate", async () => {

    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("from crm_leads where")) return { rows: [{ id: DEAL }] };
        if (sql.includes("returning *"))
          return {
            rows: [
              {
                ...candidate(),
                status: "queued",
                contact_id: CONTACT_OF_CAMPAIGN,
                lead_id: DEAL,
                conversation_id: CONVERSATION,
              },
            ],
          };
        return { rows: [] };
      }),
    };
    const { admin } = adminFalse((name) =>
      name === JOIN
        ? { data: { tags: ["estetica"], adicionadas: [] }, error: null }
        : { data: null, error: null },
    );
    const pegada = await criarPegadaDoCandidato(
      db as never,
      admin,
      ORG,
      campaign,
      withLabels(["estetica"]),
      candidate(),
      CONTACT_OF_CAMPAIGN,
    );
    expect(pegada.status).toBe("queued");
    expect(m.negocio).not.toHaveBeenCalled();
  });
});

type Row = { status: string; config: Record<string, unknown> | null };
function poolOfLie(campaignRow: Row | null, updates = true) {
  const queries: { texto: string; params: unknown[] }[] = [];
  const customer = {
    query: vi.fn(async (text: string, params: unknown[] = []) => {
      queries.push({ texto: text, params });
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
      if (text.startsWith("select status, config")) return { rows: campaignRow ? [campaignRow] : [] };
      if (text === AJUSTE_DE_ETIQUETAS_SQL) return { rows: updates ? [{ id: CAMPAIGN }] : [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return { pool: { connect: async () => customer } as never, consultas: queries };
}
const wrote = (queries: { texto: string }[]) =>
  queries.some((q) => q.texto === AJUSTE_DE_ETIQUETAS_SQL);

describe("adjust_tags: only paused campaign, only from this organization, with the pace ruler", () => {
  it("campaign that does not exist: 404, without writing", async () => {
    const { pool, consultas: queries } = poolOfLie(null);
    await expect(adjustTags(pool, ORG, CAMPAIGN, ["vip"])).rejects.toMatchObject({ status: 404 });
    expect(wrote(queries)).toBe(false);
  });

  it.each(["running", "draft", "completed"])("campaign %s: 409, without writing", async (status) => {
    const { pool, consultas: queries } = poolOfLie({ status, config: { contact_tags: ["x"] } });
    await expect(adjustTags(pool, ORG, CAMPAIGN, ["vip"])).rejects.toMatchObject({ status: 409 });
    expect(wrote(queries)).toBe(false);
  });

  it("no configuration (never started): 409, no writing", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: null });
    await expect(adjustTags(pool, ORG, CAMPAIGN, ["vip"])).rejects.toMatchObject({ status: 409 });
    expect(wrote(queries)).toBe(false);
  });

  it("paused: writes with organization, id and the list in JSON, and returns how much", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: { contact_tags: ["estetica"] } });
    const result = await adjustTags(pool, ORG, CAMPAIGN, ["vip", "odonto"]);
    expect(result).toEqual({
      previous: { contact_tags: ["estetica"] },
      next: { contact_tags: ["vip", "odonto"] },
    });
    const write = queries.find((q) => q.texto === AJUSTE_DE_ETIQUETAS_SQL);
    expect(write?.params).toEqual([ORG, CAMPAIGN, JSON.stringify(["vip", "odonto"])]);
  });

  it("old campaign without tags: `previous` comes out null, doesn't disappear", async () => {
    const { pool } = poolOfLie({ status: "paused", config: { daily_limit: 10 } });
    const result = await adjustTags(pool, ORG, CAMPAIGN, []);
    expect(result.previous).toEqual({ contact_tags: null });
  });

  it("someone resumed between reading and writing: `where` refused and the result is 409", async () => {
    const { pool } = poolOfLie({ status: "paused", config: { contact_tags: [] } }, false);
    await expect(adjustTags(pool, ORG, CAMPAIGN, ["vip"])).rejects.toMatchObject({ status: 409 });
  });
});

describe("the update text only changes the tag key and requires pause", () => {
  const text = AJUSTE_DE_ETIQUETAS_SQL.replace(/\s+/g, " ");

  it("filters by organization and id", () => {
    expect(text).toContain("where organization_id = $1 and id = $2");
  });

  it("only changes paused campaign with configuration", () => {
    expect(text).toContain("status = 'paused' and config is not null");
  });

  it("merges with `||` and does not replace the entire configuration", () => {
    expect(text).toContain("set config = config || jsonb_build_object('contact_tags', $3::jsonb)");
    expect(text).not.toMatch(/set config\s*=\s*\$/);
  });
});

describe("route accepts adjust_tags with the same closed format as rhythm", () => {
  const valido = { action: "adjust_tags", id: CAMPAIGN, contact_tags: ["estetica"] };

  it("accepts the list and normalizes it", () => {
    const parsed = prospectingInputSchema.parse({ ...valido, contact_tags: [" Estetica "] });
    expect(parsed).toMatchObject({ action: "adjust_tags", contact_tags: ["estetica"] });
  });

  it("empty list is a valid setting (remove labels)", () => {
    expect(prospectingInputSchema.safeParse({ ...valido, contact_tags: [] }).success).toBe(true);
  });

  it("refuses additional field — connection, agent, instruction are closed", () => {
    for (const field of ["instruction", "agent_id", "channel_session_id", "organization_id"]) {
      expect(
        prospectingInputSchema.safeParse({ ...valido, [field]: "x" }).success,
        `o campo ${field} não pode passar por adjust_tags`,
      ).toBe(false);
    }
  });

  it("requires the list: omitted value is an error, does not 'delete without warning'", () => {
    expect(prospectingInputSchema.safeParse({ action: "adjust_tags", id: CAMPAIGN }).success).toBe(false);
  });

  it("refuse more than 5", () => {
    expect(
      prospectingInputSchema.safeParse({ ...valido, contact_tags: ["a", "b", "c", "d", "e", "f"] })
        .success,
    ).toBe(false);
  });
});
