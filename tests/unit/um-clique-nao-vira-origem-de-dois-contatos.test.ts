import { beforeEach, describe, expect, it, vi } from "vitest";

import { estamparOrigemDaPagina } from "@/lib/leads/origem-do-site";
import {
  casarOrigemPorHorario,
  esquecerChaveDaOrigemPorHorario,
} from "@/lib/leads/origem-por-horario";
import { casarClickRef } from "@/lib/plataformas-de-anuncio/meta/captura-de-clique";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

const ORG = "org-1";
const NUMBER = "+5511988887777";

let tables: Record<string, Row[]> = {};


function functionvalueOfnativecode(row: Row, column: string): unknown {
  const [col, key] = column.split("->>");
  const value = row[col!];
  if (key === undefined) return value;
  const inside = (value as Row | null | undefined)?.[key];
  return inside == null ? null : String(inside);
}

function query(table: string, type: "select" | "update", payload?: Row) {
  const filters: Filter[] = [];
  let limit = Infinity;
  const run = () => {
    const matched = (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
    if (type === "update") for (const l of matched) Object.assign(l, structuredClone(payload));
    return matched.slice(0, limit).map((l) => structuredClone(l));
  };
  const chain: Record<string, unknown> = {
    eq: (c: string, v: unknown) => (filters.push((l) => functionvalueOfnativecode(l, c) === v), chain),
    is: (c: string, v: unknown) => (filters.push((l) => (functionvalueOfnativecode(l, c) ?? null) === v), chain),
    not: (c: string, op: string, v: unknown) => (
      filters.push((l) => (functionvalueOfnativecode(l, c) ?? null) !== v), chain
    ),
    gte: (c: string, v: string) => (filters.push((l) => String(functionvalueOfnativecode(l, c)) >= v), chain),
    in: (c: string, vs: unknown[]) => (filters.push((l) => vs.includes(functionvalueOfnativecode(l, c))), chain),
    order: () => chain,
    limit: (n: number) => ((limit = n), chain),
    select: () => chain,
    maybeSingle: async () => {
      const rows = run();
      return { data: rows[0] ?? null, count: rows.length, error: null };
    },
    then: (resolve: (v: unknown) => void) =>
      Promise.resolve({ data: run(), error: null }).then(resolve),
  };
  return chain;
}

const admin = {
  from: (table: string) => ({
    select: () => query(table, "select"),
    update: (payload: Row) => query(table, "update", payload),
  }),

  async rpc(name: string, args: Row) {
    if (name !== "fn_estampar_atribuicao_de_anuncio") return { error: { message: name } };
    for (const c of tables.contacts ?? []) {
      const meta = c.source_metadata as Row;
      if (c.id !== args.p_contact || c.organization_id !== args.p_org || meta.ad_platform != null)
        continue;
      c.source = args.p_platform;
      c.source_metadata = { ...meta, ...(args.p_metadata as Row) };
    }
    return { error: null };
  },
} as never;

const contact = (id: string) => tables.contacts!.find((c) => c.id === id)!;
const click = () => tables.meta_ads_click_refs![0]!;

beforeEach(() => {
  esquecerChaveDaOrigemPorHorario();
  const UTM = { utm_source: "site", utm_campaign: "Landing · Verão" };
  tables = {
    organizations: [{ id: ORG, settings: { conversions: { site_origin_by_click_time: true } } }],
    meta_ads_click_refs: [
      {
        id: "clique-de-x",
        organization_id: ORG,
        token: "K7M2P9",
        tracking_link_id: "link-1",
        utm: UTM,
        created_at: new Date(Date.now() - 60_000).toISOString(),
        matched_at: null,
        contact_id: null,
      },
    ],
    ad_tracking_links: [{ id: "link-1", organization_id: ORG, whatsapp_e164: NUMBER }],
    channel_sessions: [{ id: "sessao-1", organization_id: ORG, phone_number: NUMBER }],
    messages: [
      { id: "msg-y", organization_id: ORG, contact_id: "y", direction: "inbound" },
      { id: "msg-x", organization_id: ORG, contact_id: "x", direction: "inbound" },
    ],
    contacts: ["x", "y"].map((id) => ({
      id,
      organization_id: ORG,
      source: "whatsapp",
      source_metadata: { waha_chat_id: `${id}@c.us` },
    })),
    crm_leads: [],
  };
});


async function yDeduzClick() {
  await casarOrigemPorHorario(admin, {
    organizationId: ORG,
    contactId: "y",
    messageId: "msg-y",
    channelSessionId: "sessao-1",
  });

  const y = contact("y");
  tables.crm_leads!.push({
    id: "card-y",
    organization_id: ORG,
    contact_id: "y",
    source: y.source,
    source_metadata: structuredClone(y.source_metadata),
    tags: ["Website"],
  });
}


async function xProofClick() {
  const casado = await casarClickRef(admin, ORG, "K7M2P9", "x");
  expect(casado, "o código de X não casou").not.toBeNull();
  await estamparOrigemDaPagina(admin, ORG, "x", {
    utm: casado!.utm,
    capturadaEm: new Date().toISOString(),
  });
}

describe("Y deduces the click from the time, then X proves it with [ref:]", () => {
  it("the premise: the deduction gave the click and the origin of the website to Y", async () => {
    await yDeduzClick();

    expect(click().contact_id).toBe("y");
    expect(click().matched_at).toBeNull();
    expect(contact("y").source).toBe("site");
    expect(contact("y").source_metadata).toMatchObject({
      origem_inferida_por: "horario",
      utm_campaign: "Landing · Verão",
    });
  });

  it("In the end, only X has the origin of that click", async () => {
    await yDeduzClick();
    await xProofClick();

    expect(click().contact_id).toBe("x");
    expect(click().matched_at).not.toBeNull();
    expect(contact("x").source).toBe("site");
    expect(contact("x").source_metadata).toMatchObject({ utm_campaign: "Landing · Verão" });


    expect(contact("y").source).toBe("whatsapp");
    expect(contact("y").source_metadata).toEqual({ waha_chat_id: "y@c.us" });
  });

  it("Y's card, which copied its origin at birth, also loses it", async () => {
    await yDeduzClick();
    await xProofClick();

    const card = tables.crm_leads!.find((l) => l.id === "card-y")!;
    expect(card.source).toBe("whatsapp");
    expect(card.source_metadata).toEqual({ waha_chat_id: "y@c.us" });
    expect(card.tags).toEqual([]);
  });

  it("PROVEN origin of another contact is never undone by this path", async () => {


    const y = contact("y");
    y.source = "site";
    y.source_metadata = { ad_platform: "site", origem: "site", utm_campaign: "Other" };
    click().contact_id = "y";

    await xProofClick();

    expect(contact("y").source).toBe("site");
    expect(contact("y").source_metadata).toEqual({
      ad_platform: "site",
      origem: "site",
      utm_campaign: "Other",
    });
  });
});
