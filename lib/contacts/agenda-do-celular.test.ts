import { describe, expect, it, vi } from "vitest";

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import type { ContatoDoAparelho } from "@/lib/channels";

import {
  candidatoDaAgenda,
  sincronizarAgendaDoCelular,
  TAMANHO_DA_PAGINA,
  TETO_DE_IMPORTACOES,
  TETO_DE_LEITURA,
  type AgendaDeps,
} from "./agenda-do-celular";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";

function calendar(id: string, extra: Partial<ContatoDoAparelho> = {}): ContatoDoAparelho {
  return { id, name: null, pushname: null, isMyContact: true, isWAContact: true, isMe: false, ...extra };
}

function fakeDeps(options: {
  paginas?: ContatoDoAparelho[][];
  existentes?: string[];
  falhaUpsertEm?: string[];
  upsertNulo?: boolean;
  falhaEmit?: boolean;
  falhaMarca?: boolean;
  falhaNome?: boolean;
} = {}) {
  const pages = options.paginas ?? [[]];
  const variantsInDatabase = new Set((options.existentes ?? []).flatMap(phoneLookupVariants));
  const offsets: number[] = [];
  const upserts: Array<{ telefone: string; chatId: string; notify: string | null }> = [];
  const emits: string[] = [];
  const audits: Array<Record<string, unknown>> = [];
  const markedItems: string[] = [];
  const names: Array<{ contactId: string; nome: string }> = [];
  const deps: AgendaDeps = {
    listarPagina: async (_session, page) => {
      offsets.push(page.offset);
      return pages[page.offset / TAMANHO_DA_PAGINA] ?? [];
    },
    telefonesExistentes: async (_org, variants) =>
      new Set(variants.filter((v) => variantsInDatabase.has(v))),
    titularesApagados: async () => ({ apagados: new Set<string>() }),
    upsertContato: async (e) => {
      upserts.push(e);
      if (options.falhaUpsertEm?.includes(e.telefone)) throw new Error("rpc indisponível");
      if (options.upsertNulo) return null;
      for (const v of phoneLookupVariants(e.telefone)) variantsInDatabase.add(v);
      return `contato-${upserts.length}`;
    },
    emitirContatoCriado: async (e) => {
      if (options.falhaEmit) throw new Error("emit indisponível");
      emits.push(e.contactId);
    },
    marcarOrigem: async (_org, ids) => {
      if (options.falhaMarca) throw new Error("update indisponível");
      markedItems.push(...ids);
    },
    gravarNomeDaAgenda: async (_org, contactId, nameLocal) => {
      if (options.falhaNome) throw new Error("update indisponível");
      names.push({ contactId, nome: nameLocal });
    },
    audit: async (entry) => {
      audits.push(entry as unknown as Record<string, unknown>);
    },
  };
  return { deps, offsets, upserts, emits, audits, marcados: markedItems, nomes: names };
}

async function sync(f: ReturnType<typeof fakeDeps>, offset = 0) {
  return sincronizarAgendaDoCelular(f.deps, {
    organizationId: ORG,
    session: "s1",
    actorUserId: USER,
    requestId: "req-1",
    offset,
  });
}

function ofNoweb(raw: {
  id: string;
  lid?: string;
  name?: string | null;
  notify?: string | null;
  pushname?: string | null;
}): ContatoDoAparelho {
  return {
    id: raw.id,
    name: raw.name ?? null,
    pushname: raw.pushname ?? null,
    isMyContact: null,
    isWAContact: null,
    isMe: null,
  };
}

describe("Address-book candidate", () => {
  it("The three saved-contact states: explicit WEBJS and NOWEB through `name`", () => {
    expect(candidatoDaAgenda(calendar("5511999990001@c.us"))).toEqual({ telefone: "+5511999990001" });
    expect(candidatoDaAgenda(calendar("5511999990001@c.us", { isMyContact: false }))).toEqual({
      ignorado: "nao_salvo_na_agenda",
    });
    expect(
      candidatoDaAgenda(
        ofNoweb({ id: "5511999990001@c.us", lid: "100000000000001@lid", name: "Maria da Agenda", notify: "maria.perfil" }),
      ),
    ).toEqual({ telefone: "+5511999990001" });
    expect(candidatoDaAgenda(ofNoweb({ id: "5511999990002@c.us", notify: "jose.perfil" }))).toEqual({
      ignorado: "nao_salvo_na_agenda",
    });
    expect(candidatoDaAgenda(ofNoweb({ id: "5511999990003@c.us", name: "   " }))).toEqual({
      ignorado: "nao_salvo_na_agenda",
    });
    expect(
      candidatoDaAgenda(calendar("5511999990004@c.us", { isMyContact: false, name: "Quem não foi salvo" })),
    ).toEqual({ ignorado: "nao_salvo_na_agenda" });
  });

  it("Excludes operator, groups, opaque identity and people without WhatsApp", () => {
    expect(candidatoDaAgenda(calendar("5511999990001@c.us", { isMe: true }))).toEqual({
      ignorado: "numero_do_operador",
    });
    expect(candidatoDaAgenda(calendar("123456789-1234@g.us"))).toEqual({ ignorado: "nao_e_pessoa" });
    expect(candidatoDaAgenda(calendar("100000000000001@lid"))).toEqual({ ignorado: "nao_e_pessoa" });
    expect(candidatoDaAgenda(calendar("5511999990001@c.us", { isWAContact: false }))).toEqual({
      ignorado: "sem_whatsapp",
    });
  });

  it("Rejects phones outside E.164 and oversized IDs from external input", () => {
    expect(candidatoDaAgenda(calendar("123@c.us"))).toEqual({ ignorado: "sem_numero_utilizavel" });
    expect(candidatoDaAgenda(calendar(`${"5".repeat(200)}@c.us`))).toEqual({
      ignorado: "sem_numero_utilizavel",
    });
  });
});

describe("Synchronize mobile address book", () => {
  it("Imports saved contacts through the SAME webhook upsert with address-book names", async () => {
    const f = fakeDeps({
      paginas: [[
        calendar("5511999990001@c.us", { name: "Maria da Agenda", pushname: "maria.perfil" }),
        calendar("5511999990002@c.us", { isMyContact: false }),
        calendar("5511999990003@c.us", { isMe: true }),
        calendar("123-160000000000@g.us"),
        calendar("5511999990004@c.us", { isWAContact: false }),
      ]],
    });
    const summary = await sync(f);
    expect(summary).toEqual({
      lidos: 5,
      importados: 1,
      ja_existentes: 0,
      ignorados: 4,
      erros: 0,
      truncado: false,
      proximo_offset: null,
    });
    expect(f.upserts).toEqual([
      { organizationId: ORG, telefone: "+5511999990001", chatId: "5511999990001@c.us", notify: "maria.perfil" },
    ]);
    expect(f.emits).toEqual(["contato-1"]);
  });

  it("NOWEB without `isMyContact` imports by address-book `name` and excludes profile-only entries", async () => {
    const f = fakeDeps({
      paginas: [[
        ofNoweb({ id: "5511999990001@c.us", lid: "100000000000001@lid", name: "Maria da Agenda", notify: "maria.perfil" }),
        ofNoweb({ id: "5511999990002@c.us", notify: "jose.perfil" }),
      ]],
    });
    const summaryLocal = await sync(f);
    expect(summaryLocal).toEqual({
      lidos: 2,
      importados: 1,
      ja_existentes: 0,
      ignorados: 1,
      erros: 0,
      truncado: false,
      proximo_offset: null,
    });
    expect(f.upserts.map((u) => u.chatId)).toEqual(["5511999990001@c.us"]);
    expect(f.nomes).toEqual([{ contactId: "contato-1", nome: "Maria da Agenda" }]);
  });

  it("An address-book name goes to the team field, never the customer-visible name (#2439)", async () => {
    const f = fakeDeps({
      paginas: [[
        calendar("5511999990001@c.us", { name: "João obra", pushname: "joao" }),
        calendar("5511999990002@c.us", { name: "+55 11 99999-0002" }),
      ]],
    });
    await sync(f);
    expect(f.upserts.map((u) => u.notify)).toEqual(["joao", null]);
    expect(f.nomes).toEqual([{ contactId: "contato-1", nome: "João obra" }]);
  });

  it("Failed address-book-name writes neither undo creation nor abort the batch", async () => {
    const f = fakeDeps({
      paginas: [[calendar("5511999990001@c.us", { name: "Ana" }), calendar("5511999990002@c.us", { name: "Bia" })]],
      falhaNome: true,
    });
    const summaryLocal2 = await sync(f);
    expect(summaryLocal2.importados).toBe(2);
    expect(summaryLocal2.erros).toBe(0);
    expect(f.emits).toEqual(["contato-1", "contato-2"]);
  });

  it("Paginates until a short page and sums rows read", async () => {
    const pageFull = Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) =>
      calendar(`5511999${String(i).padStart(7, "0")}@c.us`),
    );
    const f = fakeDeps({ paginas: [pageFull, [calendar("5511888880001@c.us"), calendar("5511888880002@c.us")]] });
    const summaryLocal3 = await sync(f);
    expect(summaryLocal3.lidos).toBe(TAMANHO_DA_PAGINA + 2);
    expect(summaryLocal3.importados).toBe(TAMANHO_DA_PAGINA + 2);
    expect(summaryLocal3.truncado).toBe(false);
    expect(f.offsets).toEqual([0, TAMANHO_DA_PAGINA]);
  });

  it("An already registered phone is counted and SKIPPED without upsert", async () => {
    const f = fakeDeps({
      paginas: [[calendar("5511999990001@c.us"), calendar("5511999990002@c.us")]],
      existentes: ["+5511999990001"],
    });
    const summaryLocal4 = await sync(f);
    expect(summaryLocal4).toMatchObject({ importados: 1, ja_existentes: 1 });
    expect(f.upserts.map((u) => u.telefone)).toEqual(["+5511999990002"]);
  });

  it("The ninth digit matters: a 12-digit address-book number matches a canonical 13-digit contact", async () => {
    const f = fakeDeps({
      paginas: [[calendar("553199990001@c.us")]],
      existentes: ["+5531999990001"],
    });
    const summaryLocal5 = await sync(f);
    expect(summaryLocal5).toMatchObject({ ja_existentes: 1, importados: 0 });
    expect(f.upserts).toHaveLength(0);
  });

  it("The SAME number appearing twice becomes ONE contact", async () => {
    const f = fakeDeps({
      paginas: [[calendar("5511999990001@c.us"), calendar("551199990001@c.us")]],
    });
    const summaryLocal6 = await sync(f);
    expect(summaryLocal6).toMatchObject({ importados: 1, ignorados: 1 });
    expect(f.upserts).toHaveLength(1);
  });

  it("The READ cap truncates the page and returns the cursor without looping", async () => {
    const outsideOfCalendar = () =>
      Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) =>
        calendar(`5511777${String(i).padStart(7, "0")}@c.us`, { isMyContact: false }),
      );
    const pagesLocal = Array.from({ length: TETO_DE_LEITURA / TAMANHO_DA_PAGINA + 5 }, () => outsideOfCalendar());
    const f = fakeDeps({ paginas: pagesLocal });
    const summaryLocal7 = await sync(f);
    expect(summaryLocal7.lidos).toBe(TETO_DE_LEITURA);
    expect(summaryLocal7.truncado).toBe(true);
    expect(f.offsets).toHaveLength(TETO_DE_LEITURA / TAMANHO_DA_PAGINA);
    expect(summaryLocal7.proximo_offset).toBe(TETO_DE_LEITURA);
  });

  it("The IMPORT cap stops at 500 creations and points the cursor to the first UNSAVED row", async () => {
    const pageFullLocal = (n: number) =>
      Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) =>
        calendar(`5511666${String(n * 1000 + i).padStart(7, "0")}@c.us`),
      );
    const f = fakeDeps({ paginas: [0, 1, 2, 3, 4, 5].map((n) => pageFullLocal(n)) });
    const summaryLocal8 = await sync(f);
    expect(summaryLocal8.importados).toBe(TETO_DE_IMPORTACOES);
    expect(summaryLocal8.truncado).toBe(true);
    expect(f.upserts).toHaveLength(TETO_DE_IMPORTACOES);
    expect(summaryLocal8.proximo_offset).toBe(TETO_DE_IMPORTACOES);
  });

  it("A 1,500-contact test address book resumes each click, imports all entries and finishes untruncated", async () => {
    const TOTAL = 1500;
    const pagesLocal2 = Array.from({ length: TOTAL / TAMANHO_DA_PAGINA }, (_, p) =>
      Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) =>
        calendar(`5511${String(p * TAMANHO_DA_PAGINA + i).padStart(8, "0")}@c.us`),
      ),
    );
    const f = fakeDeps({ paginas: pagesLocal2 });

    type Click = {
      offset: number;
      lidos: number;
      importados: number;
      ja_existentes: number;
      truncado: boolean;
      proximo_offset: number | null;
    };
    const clicks: Click[] = [];
    let offset = 0;
    for (let n = 1; ; n += 1) {
      const r = await sync(f, offset);
      clicks.push({
        offset,
        lidos: r.lidos,
        importados: r.importados,
        ja_existentes: r.ja_existentes,
        truncado: r.truncado,
        proximo_offset: r.proximo_offset,
      });
      const numbers = JSON.stringify(clicks, null, 0);
      if (!r.truncado) break;
      expect(r.importados, `cliques: ${numbers}`).toBeGreaterThan(0);
      expect(r.proximo_offset, `cliques: ${numbers}`).not.toBeNull();
      offset = r.proximo_offset as number;
      expect(n, `cliques: ${numbers}`).toBeLessThan(6);
    }

    expect(clicks).toEqual([
      { offset: 0, lidos: 1000, importados: 500, ja_existentes: 0, truncado: true, proximo_offset: 500 },
      { offset: 500, lidos: 1000, importados: 500, ja_existentes: 0, truncado: true, proximo_offset: 1000 },
      { offset: 1000, lidos: 500, importados: 500, ja_existentes: 0, truncado: false, proximo_offset: null },
    ]);
    expect(f.upserts).toHaveLength(TOTAL);
    expect(new Set(f.upserts.map((u) => u.telefone)).size).toBe(TOTAL);
    expect(f.offsets.slice(0, 11)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 500]);
  });

  it("A small 12-contact address book completes in ONE click without a pending cursor", async () => {
    const pagesLocal3 = [
      Array.from({ length: 12 }, (_, i) => calendar(`5511555${String(i).padStart(7, "0")}@c.us`)),
    ];
    const f = fakeDeps({ paginas: pagesLocal3 });
    const summaryLocal9 = await sync(f);
    expect(summaryLocal9).toMatchObject({
      lidos: 12,
      importados: 12,
      ja_existentes: 0,
      truncado: false,
      proximo_offset: null,
    });
    expect(f.offsets).toEqual([0]);
    expect(f.upserts).toHaveLength(12);
  });

  it("ONE contact failure becomes a named error while the batch continues", async () => {
    const f = fakeDeps({
      paginas: [[
        calendar("5511999990001@c.us"),
        calendar("5511999990002@c.us"),
        calendar("5511999990003@c.us"),
      ]],
      falhaUpsertEm: ["+5511999990002"],
    });
    const summaryLocal10 = await sync(f);
    expect(summaryLocal10).toMatchObject({ importados: 2, erros: 1 });
  });

  it("An upsert returning null counts as error, never imported", async () => {
    const f = fakeDeps({ paginas: [[calendar("5511999990001@c.us")]], upsertNulo: true });
    const summaryLocal11 = await sync(f);
    expect(summaryLocal11).toMatchObject({ importados: 0, erros: 1 });
    expect(f.emits).toHaveLength(0);
  });

  it("A failed contact.created event neither undoes creation nor aborts the batch", async () => {
    const f = fakeDeps({
      paginas: [[calendar("5511999990001@c.us"), calendar("5511999990002@c.us")]],
      falhaEmit: true,
    });
    const summaryLocal12 = await sync(f);
    expect(summaryLocal12).toMatchObject({ importados: 2, erros: 0 });
  });

  it("Stamps address-book source ONLY on newly created contacts (doc 158)", async () => {
    const f = fakeDeps({
      paginas: [[calendar("5511999990001@c.us"), calendar("5511999990002@c.us"), calendar("5511999990003@c.us")]],
      existentes: ["+5511999990002"],
      falhaUpsertEm: ["+5511999990003"],
    });
    await sync(f);
    expect(f.marcados).toEqual(["contato-1"]);
  });

  it("Failed source stamping neither undoes creation nor aborts the batch", async () => {
    const f = fakeDeps({
      paginas: [[calendar("5511999990001@c.us"), calendar("5511999990002@c.us")]],
      falhaMarca: true,
    });
    const summaryLocal13 = await sync(f);
    expect(summaryLocal13).toMatchObject({ importados: 2, erros: 0 });
    expect(f.audits).toHaveLength(1);
  });

  it("Audits the operation with the complete summary", async () => {
    const f = fakeDeps({ paginas: [[calendar("5511999990001@c.us")]], existentes: ["+5511999990002"] });
    await sync(f);
    expect(f.audits).toHaveLength(1);
    expect(f.audits[0]).toMatchObject({
      action: "contacts.synced_from_phone",
      actorUserId: USER,
      organizationId: ORG,
      resourceType: "contact",
      requestId: "req-1",
      metadata: { lidos: 1, importados: 1, ja_existentes: 0 },
    });
  });

  it("An empty NOWEB address book without storage returns zeros without changes", async () => {
    const f = fakeDeps({ paginas: [[]] });
    const summaryLocal14 = await sync(f);
    expect(summaryLocal14).toEqual({
      lidos: 0,
      importados: 0,
      ja_existentes: 0,
      ignorados: 0,
      erros: 0,
      truncado: false,
      proximo_offset: null,
    });
    expect(f.upserts).toHaveLength(0);
    expect(f.audits).toHaveLength(1);
  });
});

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
