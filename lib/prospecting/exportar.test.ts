import { describe, expect, it } from "vitest";

import { parseImportFile } from "@/lib/spreadsheet/ler-arquivo";
import { readProspectingSpreadsheet } from "@/lib/prospecting/planilha";
import {
  LIST_COLUMNS,
  listCsv,
  qualifiesForList,
  linkContacts,
  outsideListReason,
  isOnList,
  isNotContacted,
  listFilename,
  listSummary,
  companyStatus,
  type ListCandidate,
  type ListContact,
} from "@/lib/prospecting/exportar";

function company(extra: Partial<ListCandidate["data"]> = {}): ListCandidate["data"] {
  return {
    name: "Padaria do Zé",
    phone: "+5511988887777",
    website: "https://padaria.test/",
    category: "Padaria",
    address: "Rua das Flores, 10 - São Paulo",
    emails: ["contato@padaria.test"],
    socials: ["https://instagram.com/padaria"],
    ...extra,
  };
}

function row(extra: Partial<ListCandidate> = {}): ListCandidate {
  return { status: "new", attempted_at: null, data: company(), ...extra };
}

describe("Who remains eligible for outreach", () => {
  it("Only never-attempted candidates still in the queue are eligible", () => {
    expect(isNotContacted(row({ status: "new" }))).toBe(true);
    expect(isNotContacted(row({ status: "queued" }))).toBe(true);
    for (const status of ["sending", "sent", "skipped", "failed"]) {
      expect(isNotContacted(row({ status }))).toBe(false);
    }
  });

  it("A recorded attempt excludes the company even if status returned to queued", () => {
    expect(isNotContacted(row({ status: "queued", attempted_at: "2026-11-01T12:00:00Z" }))).toBe(false);
  });

  it("Numbers without WhatsApp and rows without phones are excluded", () => {
    expect(isNotContacted(row({ data: company({ whatsapp: { existe: false } }) }))).toBe(false);
    expect(isNotContacted(row({ data: company({ phone: null }) }))).toBe(false);
  });

  it("Summary counts the entire campaign list", () => {
    const summary = listSummary([
      row(),
      row({ status: "sent", attempted_at: "2026-11-01T12:00:00Z" }),
      row({ status: "queued" }),
    ]);
    expect(summary).toEqual({
      total: 3,
      nao_abordadas: 2,
      todas: 3,
      fora_da_lista: { dados_apagados: 0, pediu_para_parar: 0, ficha_pessoal: 0 },
    });
  });
});

describe("CSV file", () => {
  it("Uses BOM, `;` and import-template columns", () => {
    const csv = listCsv([row()]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const [header] = csv.replace("\uFEFF", "").split("\r\n");
    expect(header).toBe("empresa;telefone;site;segmento;endereco;email;redes");
    expect(header?.split(";")).toEqual([...LIST_COLUMNS]);
    expect(csv).toContain("Padaria do Zé;+5511988887777;https://padaria.test/");
  });

  it("E.164 phones have no formula apostrophe so reimport accepts them", () => {
    const csv = listCsv([row()]);
    expect(csv).toContain(";+5511988887777;");
    expect(csv).not.toContain("'+55");
  });

  it("Neutralizes formula-leading cells and protects the separator", () => {
    const csv = listCsv([
      row({ data: company({ name: "=HYPERLINK(\"x\")" }) }),
      row({ data: company({ name: "Silva; Filhos" }) }),
    ]);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('"Silva; Filhos"');
  });

  it("An empty list returns only the header", () => {
    expect(listCsv([]).replace("\uFEFF", "").trim()).toBe(LIST_COLUMNS.join(";"));
  });
});

describe("Spreadsheet importer round trip", () => {
  it("Exported files import the same companies and phones", async () => {
    const candidates = [
      row(),
      row({
        data: company({
          name: "Mercado \"Central\"",
          phone: "+5521977776666",
          website: null,
          address: null,
          emails: ["a@x.test", "b@x.test"],
          socials: [],
        }),
      }),
    ];
    const csv = listCsv(candidates);
    const bytes = new TextEncoder().encode(csv).buffer as ArrayBuffer;
    const read = await parseImportFile(bytes, "lista.csv");
    expect(read.ok).toBe(true);
    if (!read.ok) return;

    const spreadsheet = readProspectingSpreadsheet(read.sheet);
    expect("erro" in spreadsheet).toBe(false);
    if ("erro" in spreadsheet) return;

    expect(spreadsheet.erros).toEqual([]);
    expect(spreadsheet.candidatos.map((c) => c.prospect.name)).toEqual([
      "Padaria do Zé",
      'Mercado "Central"',
    ]);
    expect(spreadsheet.candidatos.map((c) => c.prospect.phone)).toEqual([
      "+5511988887777",
      "+5521977776666",
    ]);
    expect(spreadsheet.candidatos[1]?.prospect.emails).toEqual(["a@x.test", "b@x.test"]);
  });
});

describe("The complete finished-campaign list", () => {
  const contacted = (nameLocal: string, phoneLocal: string, extra: Partial<ListCandidate> = {}) =>
    row({
      status: "sent",
      attempted_at: "2026-11-01T12:00:00Z",
      phone: phoneLocal,
      data: company({ name: nameLocal, phone: phoneLocal }),
      ...extra,
    });

  const CAMPAIGN_COMPLETED: ListCandidate[] = [
    contacted("Sem Resposta", "+5511911110001"),
    contacted("Respondeu Sim", "+5511911110002", { respondeu: true }),
    contacted("Falhou Antes", "+5511911110003", { status: "failed", attempted_at: null }),
    contacted("Pediu Parar", "+5511911110004", { contact_id: "c-bloqueado" }),
    contacted("Recusou Marketing", "+5511911110005"),
    contacted("Contato Pessoal", "+5511987650006"),
    contacted("Anonymized", "+5511911110007", { contact_id: "c-anonimo" }),
    row({ status: "skipped", suprimida: true, phone: null, data: company({ name: "Cliente Anonimizado #3", phone: null }) }),
  ];
  const CONTACTS: ListContact[] = [
    { id: "c-bloqueado", telefone: "+5511911110004", is_blocked: true },
    { id: "c-recusa", telefone: "+5511911110005", consent: { marketing: { granted: false } } },
    { id: "c-pessoal", telefone: "+551187650006", is_personal: true },
    { id: "c-anonimo", telefone: null, is_anonymized: true },
    { id: "c-ok", telefone: "+5511911110002" },
  ];
  const enabledItems = linkContacts(CAMPAIGN_COMPLETED, CONTACTS);

  it("Returns all M exportable companies and none that must never be exported", () => {
    const leave = enabledItems.filter(isOnList);
    expect(leave.map((c) => c.data.name)).toEqual(["Sem Resposta", "Respondeu Sim", "Falhou Antes"]);

    const csv = listCsv(leave, { comSituacao: true });
    for (const vetoed of ["Pediu Parar", "Recusou Marketing", "Contato Pessoal", "Anonymized", "Cliente Anonimizado"])
      expect(csv).not.toContain(vetoed);
    for (const phoneLocal2 of ["+5511911110004", "+5511911110005", "+5511987650006", "+5511911110007"])
      expect(csv).not.toContain(phoneLocal2);
  });

  it("The uncontacted list is empty and the summary counts exclusions by reason", () => {
    expect(enabledItems.filter((c) => qualifiesForList(c, "nao_abordadas"))).toEqual([]);
    expect(listSummary(enabledItems)).toEqual({
      total: 8,
      nao_abordadas: 0,
      todas: 3,
      fora_da_lista: { dados_apagados: 2, pediu_para_parar: 2, ficha_pessoal: 1 },
    });
  });

  it("People requesting STOP are also excluded from the uncontacted list", () => {
    const [newLocal] = linkContacts(
      [row({ phone: "+5511911110009", data: company({ phone: "+5511911110009" }) })],
      [{ id: "x", telefone: "+5511911110009", consent: { marketing: { declined_at: "2026-11-01T00:00:00Z" } } }],
    );
    expect(isNotContacted(newLocal!)).toBe(true);
    expect(outsideListReason(newLocal!)).toBe("pediu_para_parar");
    expect(qualifiesForList(newLocal!, "nao_abordadas")).toBe(false);
  });

  it("The final `situacao` column states each company's outcome", () => {
    const csv = listCsv(enabledItems.filter(isOnList), { comSituacao: true }).replace("\uFEFF", "");
    const [headerLocal, ...rows] = csv.trim().split("\r\n");
    expect(headerLocal).toBe("empresa;telefone;site;segmento;endereco;email;redes;situacao");
    expect(rows.map((l) => l.split(";").at(-1))).toEqual(["abordada", "respondeu", "out of the queue"]);
  });

  it("Only confirmed sends count as contacted; attempts alone do not", () => {
    const attempted = "2026-11-01T12:00:00Z";
    expect(companyStatus(row({ status: "sent", attempted_at: attempted }))).toBe("abordada");
    expect(companyStatus(row({ status: "failed", attempted_at: attempted }))).toBe("send not confirmed");
    expect(companyStatus(row({ status: "sending", attempted_at: attempted }))).toBe("send not confirmed");
    expect(companyStatus(row({ status: "queued", attempted_at: attempted }))).toBe("send not confirmed");
    expect(companyStatus(row({ status: "sent", respondeu: true }))).toBe("respondeu");
  });

  it("Uncontacted uses the SAME rules as the uncontacted export and menu count", () => {
    const campaign: ListCandidate[] = [
      row({ status: "new" }),
      row({ status: "queued" }),
      row({ status: "skipped" }),
      row({ status: "failed" }),
      row({ status: "new", data: company({ whatsapp: { existe: false } }) }),
      row({ status: "new", data: company({ phone: null }) }),
      row({ status: "sent", attempted_at: "2026-11-01T12:00:00Z" }),
    ];
    const statuses = campaign.map(companyStatus);
    expect(statuses).toEqual([
      "not contacted",
      "not contacted",
      "out of the queue",
      "out of the queue",
      "out of the queue",
      "out of the queue",
      "abordada",
    ]);
    expect(statuses.filter((s) => s === "not contacted")).toHaveLength(listSummary(campaign).nao_abordadas);
  });

  it("Status can use the organization language", () => {
    const csv = listCsv([row({ respondeu: true })], {
      comSituacao: true,
      rotuloDaSituacao: (s) => (s === "respondeu" ? "respondió" : s),
    });
    expect(csv).toContain(";respondió\r\n");
  });

  it("The complete file reimports with `situacao` ignored", async () => {
    const csv = listCsv(enabledItems.filter(isOnList), { comSituacao: true });
    const bytes = new TextEncoder().encode(csv).buffer as ArrayBuffer;
    const readLocal = await parseImportFile(bytes, "lista-completa.csv");
    expect(readLocal.ok).toBe(true);
    if (!readLocal.ok) return;
    const spreadsheetLocal = readProspectingSpreadsheet(readLocal.sheet);
    if ("erro" in spreadsheetLocal) throw new Error(spreadsheetLocal.erro);
    expect(spreadsheetLocal.erros).toEqual([]);
    expect(spreadsheetLocal.colunasIgnoradas).toEqual(["situacao"]);
    expect(spreadsheetLocal.candidatos.map((c) => c.prospect.phone)).toEqual([
      "+5511911110001",
      "+5511911110002",
      "+5511911110003",
    ]);
  });

  it("A company without any contact can be exported", () => {
    expect(outsideListReason(row())).toBeNull();
    expect(linkContacts([row()], [])[0]?.contatos).toEqual([]);
  });
});

describe("Filename", () => {
  it("The complete list uses a different name to avoid overwriting the uncontacted list", () => {
    expect(listFilename("Clínicas", new Date("2026-11-12T10:00:00Z"), "todas")).toBe(
      "lista-completa-clinicas-2026-11-12.csv",
    );
  });

  it("Creates a dated slug without accents, spaces or quotes", () => {
    expect(listFilename("Clínicas de Estética \"Sul\"", new Date("2026-11-12T10:00:00Z"))).toBe(
      "lista-clinicas-de-estetica-sul-2026-11-12.csv",
    );
  });

  it("A campaign without letters still produces a valid filename", () => {
    expect(listFilename("###", new Date("2026-11-12T10:00:00Z"))).toBe(
      "lista-prospeccao-2026-11-12.csv",
    );
  });
});
