import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  casarOrigemPorHorario,
  escolherCliquePorHorario,
  esquecerChaveDaOrigemPorHorario,
  JANELA_DO_CLIQUE_MINUTOS,
  origemPorHorarioLigada,
  type CliqueCandidato,
} from "@/lib/leads/origem-por-horario";

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const NUMBER = "+5511988887777";

function click(over: Partial<CliqueCandidato> = {}): CliqueCandidato {
  return {
    id: "c-1",
    utm: { utm_source: "meta", utm_campaign: "Verão", utm_content: "banner-a" },
    createdAt: "2026-10-02T13:00:00.000Z",
    numeroDoLink: NUMBER,
    ...over,
  };
}

describe("chooseCliquePorHorario — the decision", () => {
  it("just one candidate: it's his, with all the UTMs", () => {
    expect(escolherCliquePorHorario([click()], NUMBER)).toEqual({
      cliqueId: "c-1",
      utm: { utm_source: "meta", utm_campaign: "Verão", utm_content: "banner-a" },
      candidatos: 1,
    });
  });

  it("multiple candidates: the most recent, and only the UTMs that everyone agrees on", () => {
    const choice = escolherCliquePorHorario(
      [
        click({ id: "velho", createdAt: "2026-10-02T13:00:00.000Z" }),
        click({
          id: "novo",
          createdAt: "2026-10-02T13:05:00.000Z",
          utm: { utm_source: "meta", utm_campaign: "Lançamento", utm_content: "banner-b" },
        }),
      ],
      NUMBER,
    );
    expect(choice?.cliqueId).toBe("novo");

    expect(choice?.utm).toEqual({ utm_source: "meta" });
    expect(choice?.candidatos).toBe(2);
  });

  it("compares number by digits: session saves with and without `+`", () => {
    expect(escolherCliquePorHorario([click()], "5511988887777")?.cliqueId).toBe("c-1");
  });

  it("click for ANOTHER organization number does not belong to whoever wrote this", () => {
    expect(
      escolherCliquePorHorario([click({ numeroDoLink: "+5531977776666" })], NUMBER),
    ).toBeNull();
  });

  it("unknown session number does not filter", () => {
    expect(escolherCliquePorHorario([click()], null)?.cliqueId).toBe("c-1");
  });

  it("no candidates, nothing", () => {
    expect(escolherCliquePorHorario([], NUMBER)).toBeNull();
  });
});



interface Operation {
  tabela: string;
  tipo: "select" | "update";
  payload?: Record<string, unknown>;
  filtros: Array<[string, string, unknown]>;
}

let operations: Operation[] = [];
let rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
let clicksPending: Array<Record<string, unknown>> = [];
let errorOfClicks: { message: string } | null = null;
let firstMessageId: string | null = "msg-1";
let metadataContact: Record<string, unknown> | null = {};
let numberOfSession: string | null = NUMBER;
let reserveReturns: { id: string } | null = { id: "c-1" };
let errorOfEstampa: { message: string } | null = null;
let settingsOfCompany: unknown = { conversions: { site_origin_by_click_time: true } };

function functionObjectnativecode(table: string, type: Operation["tipo"], payload?: Record<string, unknown>) {
  const op: Operation = { tabela: table, tipo: type, payload, filtros: [] };
  operations.push(op);
  const result = (): unknown => {
    if (table === "meta_ads_click_refs" && type === "select") {
      return { data: clicksPending, error: errorOfClicks };
    }
    if (table === "meta_ads_click_refs" && type === "update")
      return { data: reserveReturns, error: null };
    if (table === "messages") {
      return {
        data: firstMessageId ? { id: firstMessageId } : null,
        count: 1,
        error: null,
      };
    }
    if (table === "organizations") return { data: { settings: settingsOfCompany }, error: null };
    if (table === "contacts") {
      return {
        data: metadataContact ? { source: "whatsapp", source_metadata: metadataContact } : null,
        error: null,
      };
    }
    if (table === "ad_tracking_links")
      return { data: [{ id: "link-1", whatsapp_e164: NUMBER }], error: null };
    if (table === "channel_sessions")
      return { data: { phone_number: numberOfSession }, error: null };
    return { data: null, error: null };
  };
  const chain: Record<string, unknown> = {};
  for (const metodo of ["eq", "is", "gte", "in", "not"]) {
    chain[metodo] = (column: string, a: unknown, b?: unknown) => {
      op.filtros.push([metodo, column, metodo === "not" ? [a, b] : a]);
      return chain;
    };
  }
  for (const metodo of ["select", "order", "limit"]) chain[metodo] = () => chain;
  chain.maybeSingle = async () => result();
  chain.then = (resolve: (v: unknown) => void) => Promise.resolve(result()).then(resolve);
  return chain;
}

const admin = {
  from(table: string) {
    return {
      select: () => functionObjectnativecode(table, "select"),
      update: (payload: Record<string, unknown>) => functionObjectnativecode(table, "update", payload),
    };
  },
  async rpc(name: string, args: Record<string, unknown>) {
    rpcs.push({ nome: name, args });
    return { error: errorOfEstampa };
  },
} as never;

const ENTRY = {
  organizationId: "org-1",
  contactId: "contato-1",
  messageId: "msg-1",
  channelSessionId: "sessao-1",
};

const estampa = () => rpcs.find((r) => r.nome === "fn_estampar_atribuicao_de_anuncio");
const updatesOfClick = () =>
  operations.filter((o) => o.tabela === "meta_ads_click_refs" && o.tipo === "update");

beforeEach(() => {
  operations = [];
  rpcs = [];
  clicksPending = [
    {
      id: "c-1",
      utm: { utm_source: "site", utm_campaign: "Landing · Verão", utm_content: "banner-a" },
      created_at: new Date(Date.now() - 2 * 60_000).toISOString(),
      tracking_link_id: "link-1",
    },
  ];
  errorOfClicks = null;
  firstMessageId = "msg-1";
  metadataContact = {};
  numberOfSession = NUMBER;
  reserveReturns = { id: "c-1" };
  errorOfEstampa = null;
  settingsOfCompany = { conversions: { site_origin_by_click_time: true } };
  esquecerChaveDaOrigemPorHorario();
});

describe("the company key (doc 259): off from the factory", () => {
  it("absent, null or non-boolean is turned off; only `true` turns on", () => {
    expect(origemPorHorarioLigada(null)).toBe(false);
    expect(origemPorHorarioLigada({})).toBe(false);
    expect(origemPorHorarioLigada({ conversions: {} })).toBe(false);
    expect(origemPorHorarioLigada({ conversions: { site_origin_by_click_time: "true" } })).toBe(false);
    expect(origemPorHorarioLigada({ conversions: { site_origin_by_click_time: true } })).toBe(true);
  });

  it("off, no clicks and no printing", async () => {
    settingsOfCompany = {};
    await casarOrigemPorHorario(admin, ENTRY);

    expect(operations.map((o) => o.tabela)).toEqual(["organizations"]);
    expect(estampa()).toBeUndefined();
  });

  it("the key is read once and remains in the memo: the second message is not read again", async () => {
    settingsOfCompany = {};
    await casarOrigemPorHorario(admin, ENTRY);
    await casarOrigemPorHorario(admin, ENTRY);

    expect(operations.filter((o) => o.tabela === "organizations")).toHaveLength(1);
    expect(operations.filter((o) => o.tabela === "meta_ads_click_refs")).toHaveLength(0);
  });
});

describe("marryOrigemByHorario — with bank", () => {
  it("new contact, without origin, with pending click: prints the origin marked as deduction", async () => {
    await casarOrigemPorHorario(admin, ENTRY);

    expect(estampa()?.args).toMatchObject({
      p_org: "org-1",
      p_contact: "contato-1",
      p_platform: "site",
      p_metadata: {
        ad_platform: "site",
        origem_inferida_por: "horario",

        origem_inferida_source_anterior: "whatsapp",
        utm_campaign: "Landing · Verão",
        utm_content: "banner-a",
      },
    });
  });

  it("the search for clicks: only from a traceable link, without owner, from this organization, within the window", async () => {
    const before = Date.now();
    await casarOrigemPorHorario(admin, ENTRY);

    const search = operations.find((o) => o.tabela === "meta_ads_click_refs" && o.tipo === "select");
    expect(search?.filtros).toEqual(
      expect.arrayContaining([
        ["eq", "organization_id", "org-1"],
        ["not", "tracking_link_id", ["is", null]],
        ["is", "matched_at", null],
        ["is", "contact_id", null],
      ]),
    );
    const since = search?.filtros.find(([m, c]) => m === "gte" && c === "created_at")?.[2] as string;
    const windowMs = before - Date.parse(since);
    expect(windowMs).toBeGreaterThanOrEqual(JANELA_DO_CLIQUE_MINUTOS * 60_000 - 1000);
    expect(windowMs).toBeLessThanOrEqual(JANELA_DO_CLIQUE_MINUTOS * 60_000 + 1000);
  });

  it("reservation records ONLY the contact — `matched_at` is null so the code can still claim", async () => {
    await casarOrigemPorHorario(admin, ENTRY);

    const [reservation] = updatesOfClick();
    expect(reservation?.payload).toEqual({ contact_id: "contato-1" });

    expect(reservation?.filtros).toEqual(
      expect.arrayContaining([
        ["eq", "id", "c-1"],
        ["is", "matched_at", null],
        ["is", "contact_id", null],
      ]),
    );
  });

  it("turned on, the common case — no click pending — costs the key and ONE click query", async () => {
    clicksPending = [];
    await casarOrigemPorHorario(admin, ENTRY);

    expect(operations.map((o) => o.tabela)).toEqual(["organizations", "meta_ads_click_refs"]);
    expect(estampa()).toBeUndefined();
  });

  it("contact that ALREADY came from an ad never receives the origin of the website", async () => {
    metadataContact = { ad_platform: "meta_ads", ad_source_id: "ctwa-1" };
    await casarOrigemPorHorario(admin, ENTRY);

    expect(updatesOfClick()).toHaveLength(0);
    expect(estampa()).toBeUndefined();
  });

  it("outside of the first message, nothing", async () => {
    firstMessageId = "msg-antiga";
    await casarOrigemPorHorario(admin, ENTRY);

    expect(updatesOfClick()).toHaveLength(0);
    expect(estampa()).toBeUndefined();
  });

  it("redelivery (without message id) nor consultation", async () => {
    await casarOrigemPorHorario(admin, { ...ENTRY, messageId: null });
    expect(operations).toHaveLength(0);
  });

  it("click link to another number: not from this contact", async () => {
    numberOfSession = "+5531977776666";
    await casarOrigemPorHorario(admin, ENTRY);

    expect(updatesOfClick()).toHaveLength(0);
    expect(estampa()).toBeUndefined();
  });

  it("another contact took the click halfway: it doesn't print", async () => {
    reserveReturns = null;
    await casarOrigemPorHorario(admin, ENTRY);
    expect(estampa()).toBeUndefined();
  });

  it("if the print fails, the click becomes an orphan again", async () => {
    errorOfEstampa = { message: "permission denied" };
    await casarOrigemPorHorario(admin, ENTRY);

    const [, returnValue] = updatesOfClick();
    expect(returnValue?.payload).toEqual({ contact_id: null });
    expect(returnValue?.filtros).toEqual(
      expect.arrayContaining([
        ["eq", "id", "c-1"],
        ["eq", "contact_id", "contato-1"],
        ["is", "matched_at", null],
      ]),
    );
  });

  it("bank failure does not drop intake", async () => {
    errorOfClicks = { message: "timeout" };
    await expect(casarOrigemPorHorario(admin, ENTRY)).resolves.toBeUndefined();
    expect(estampa()).toBeUndefined();
  });
});
