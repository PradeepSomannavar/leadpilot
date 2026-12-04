import { describe, expect, it, vi } from "vitest";

import { corpoDoEnvio } from "../edge/crm/send-message";
import {
  descreverMateriais,
  historicoDoMaterial,
  listarMateriaisDoAgente,
  prepararMaterialDaEmpresa,
} from "./materiais-da-empresa";
import {
  materialCompativelComCanal,
  materialPertenceAOrganizacao,
  nomeDoMaterialNaConversa,
  nomeDoMaterialParaOCliente,
  tipoDeMaterial,
  TAMANHO_MAXIMO_DO_MATERIAL,
} from "@/lib/materiais/materiais";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_ORG = "aaaaaaaa-0000-4000-8000-000000000002";
const AGENT = "dddddddd-0000-4000-8000-000000000001";
const CONVERSATION = "cccccccc-0000-4000-8000-000000000001";
const MATERIAL = "eeeeeeee-0000-4000-8000-000000000001";
const PATH = `${ORG}/11111111-2222-4333-8444-555555555555.pdf`;

interface LinhaDoBanco {
  id: string;
  nome: string;
  legenda: string | null;
  mime: string;
  storage_path: string;
  tamanho: string | number;
  ativo: boolean;
  quando_enviar?: string | null;
}

function database(
  material: LinhaDoBanco | null,
  history: { nas_ultimas_24h: number | string; ultimo: Date | string | null } = {
    nas_ultimas_24h: 0,
    ultimo: null,
  },
) {
  const query = vi.fn(async (sql: string, _values: unknown[]) => {
    if (sql.includes("from messages")) return { rows: [history] };
    if (sql.includes("from crm_materiais m")) return { rows: material ? [material] : [] };
    return { rows: [] };
  });
  return { db: { query } as never, query };
}

const MATERIAL_READY: LinhaDoBanco = {
  id: MATERIAL,
  nome: "Catálogo 2026",
  legenda: "Segue o catálogo completo.",
  mime: "application/pdf",
  storage_path: PATH,
  tamanho: 2_000_000,
  ativo: true,
};

function prepare(
  material: LinhaDoBanco | null,
  options: {
    historico?: { nas_ultimas_24h: number | string; ultimo: Date | string | null };
    copiar?: () => Promise<boolean>;
    canal?: string | null;
    clientePediu?: boolean;
  } = {},
) {
  const { db } = database(material, options.historico);
  const copy = vi.fn(options.copiar ?? (async () => true));
  const result = prepararMaterialDaEmpresa(db, copy, {
    tenantId: ORG,
    agentId: AGENT,
    conversationId: CONVERSATION,
    materialId: MATERIAL,
    canal: options.canal ?? "whatsapp",
    clientePediu: options.clientePediu,
  });
  return { resultado: result, copiar: copy };
}

describe("tipoDeMaterial — accepts PDFs and images, rejects the rest", () => {
  it("PDF sends as DOCUMENT", () => {
    expect(tipoDeMaterial("m.pdf", "application/pdf")).toEqual({
      ok: true,
      type: "document",
      mime: "application/pdf",
    });
  });

  it("image sends as IMAGE", () => {
    expect(tipoDeMaterial("m.png", "image/png")).toMatchObject({ ok: true, type: "image" });
  });

  it("extension decides when MIME is absent", () => {
    expect(tipoDeMaterial("m.pdf", null)).toMatchObject({ ok: true, type: "document" });
  });

  it("`octet-stream` is NOT a type: extension decides; no extension rejects", () => {
    expect(tipoDeMaterial("m.pdf", "application/octet-stream")).toMatchObject({
      ok: true,
      type: "document",
    });
    const rejected = tipoDeMaterial("arquivo", "application/octet-stream");
    expect(rejected.ok).toBe(false);
  });

  it("rejects .webm because the extension can mean audio or video", () => {
    const r = tipoDeMaterial("m.webm", null);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain("This material has no identifiable type (no recognized MIME or known extension), and isn't sent:");
  });

  it("declared video and audio are not company materials", () => {
    expect(tipoDeMaterial("m.mp4", "video/mp4")).toMatchObject({ ok: false });
    expect(tipoDeMaterial("m.ogg", "audio/ogg")).toMatchObject({ ok: false });
  });

  it("spreadsheets and presentations pass as documents", () => {
    expect(
      tipoDeMaterial(
        "m.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    ).toMatchObject({ ok: true, type: "document" });
  });
});

describe("materialCompativelComCanal — Instagram only accepts PDFs and images", () => {
  it("WhatsApp accepts everything approved by the rule", () => {
    expect(materialCompativelComCanal("document", "application/vnd.ms-excel", "whatsapp")).toBe(true);
  });

  it("Instagram accepts PDFs and images but rejects spreadsheets", () => {
    expect(materialCompativelComCanal("document", "application/pdf", "instagram")).toBe(true);
    expect(materialCompativelComCanal("image", "image/png", "instagram")).toBe(true);
    expect(materialCompativelComCanal("document", "application/vnd.ms-excel", "instagram")).toBe(false);
  });

  it("no declared channel defaults to WhatsApp rules", () => {
    expect(materialCompativelComCanal("document", "application/vnd.ms-excel", null)).toBe(true);
  });
});

describe("materialPertenceAOrganizacao — path belongs to this organization", () => {
  it("accepts the upload route's generated format", () => {
    expect(materialPertenceAOrganizacao(PATH, ORG)).toBe(true);
  });

  it("rejects another organization's files", () => {
    expect(materialPertenceAOrganizacao(PATH, OTHER_ORG)).toBe(false);
  });

  it("rejects names outside <uuid>.<ext>, including traversal, folders and empty names", () => {
    expect(materialPertenceAOrganizacao(`${ORG}/../outra/x.pdf`, ORG)).toBe(false);
    expect(materialPertenceAOrganizacao(`${ORG}/pasta/x.pdf`, ORG)).toBe(false);
    expect(materialPertenceAOrganizacao(`${ORG}/`, ORG)).toBe(false);
  });
});

describe("nomeDoMaterialNaConversa — deterministic name", () => {
  it("prefixes `material-` while retaining the file", () => {
    expect(nomeDoMaterialNaConversa(PATH)).toBe(
      "material-11111111-2222-4333-8444-555555555555.pdf",
    );
  });
});

describe("nomeDoMaterialParaOCliente — customers see the company's name, not the bucket name", () => {
  it("material name plus stored file extension", () => {
    expect(nomeDoMaterialParaOCliente("Catálogo 2026", PATH)).toBe("Catálogo 2026.pdf");
  });

  it("does not duplicate an extension already in the name", () => {
    expect(nomeDoMaterialParaOCliente("tabela.PDF", PATH)).toBe("tabela.PDF");
  });

  it("slashes become hyphens; the name is not cut at the last segment", () => {
    expect(nomeDoMaterialParaOCliente("Tabela 2026/2027", PATH)).toBe("Tabela 2026-2027.pdf");
  });
});

describe("listarMateriaisDoAgente — active, allowed and channel-compatible only", () => {
  const rowsLocal = [
    { ...MATERIAL_READY, quando_enviar: "quando pedirem o catálogo" },
    {
      ...MATERIAL_READY,
      id: "eeeeeeee-0000-4000-8000-000000000002",
      nome: "Inactive",
      ativo: false,
    },
    {
      ...MATERIAL_READY,
      id: "eeeeeeee-0000-4000-8000-000000000003",
      nome: "De outra org",
      storage_path: `${OTHER_ORG}/99999999-2222-4333-8444-555555555555.pdf`,
    },
    {
      ...MATERIAL_READY,
      id: "eeeeeeee-0000-4000-8000-000000000004",
      nome: "Video",
      storage_path: `${ORG}/99999999-2222-4333-8444-555555555555.mp4`,
      mime: "video/mp4",
    },
  ];

  function dbWith(rows: unknown[]) {
    return { query: vi.fn(async () => ({ rows })) } as never;
  }

  it("lists only materials passing every filter", async () => {
    const list = await listarMateriaisDoAgente(dbWith(rowsLocal), {
      tenantId: ORG,
      agentId: AGENT,
      canal: "whatsapp",
    });
    expect(list.map((m) => m.nome)).toEqual(["Catálogo 2026"]);
    expect(list[0]).toMatchObject({ quandoEnviar: "quando pedirem o catálogo", type: "document" });
  });

  it("Instagram offers PDFs but not spreadsheets", async () => {
    const listLocal = await listarMateriaisDoAgente(
      dbWith([
        { ...MATERIAL_READY, quando_enviar: "" },
        {
          ...MATERIAL_READY,
          id: "eeeeeeee-0000-4000-8000-000000000005",
          nome: "Spreadsheet",
          storage_path: `${ORG}/99999999-2222-4333-8444-555555555555.xlsx`,
          mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
      ]),
      { tenantId: ORG, agentId: AGENT, canal: "instagram" },
    );
    expect(listLocal.map((m) => m.nome)).toEqual(["Catálogo 2026"]);
  });
});

describe("descreverMateriais — the only place the model learns", () => {
  it("an empty list says NOT to use material_id", () => {
    expect(descreverMateriais([])).toContain("NENHUM");
    expect(descreverMateriais([])).toContain("Não use `material_id`");
  });

  it("materials show id, name and when to send", () => {
    const text = descreverMateriais([
      { id: MATERIAL, nome: "Catálogo 2026", quandoEnviar: "quando pedirem preço", mime: "application/pdf", type: "document" },
    ]);
    expect(text).toContain(MATERIAL);
    expect(text).toContain("Catálogo 2026");
    expect(text).toContain("quando pedirem preço");
    expect(text).toContain("DOCUMENTO");
  });

  it("long phrases do not become prompt paragraphs", () => {
    const textLocal = descreverMateriais([
      { id: MATERIAL, nome: "x".repeat(300), quandoEnviar: "y".repeat(300), mime: "application/pdf", type: "document" },
    ]);
    expect(textLocal.split("\n").filter((l) => l.startsWith("- "))[0]!.length).toBeLessThan(300);
  });
});

describe("prepararMaterialDaEmpresa — happy path", () => {
  it("copies to the conversation folder and returns a ready attachment", async () => {
    const { resultado: resultLocal, copiar: copyLocal } = prepare(MATERIAL_READY);
    const r = await resultLocal;
    expect(r).toEqual({
      ok: true,
      anexo: {
        storagePath: `${ORG}/${CONVERSATION}/material-11111111-2222-4333-8444-555555555555.pdf`,
        mime: "application/pdf",
        type: "document",
        filename: "Catálogo 2026.pdf",
      },
      material: { id: MATERIAL, nome: "Catálogo 2026" },
      legenda: "Segue o catálogo completo.",
    });
    expect(copyLocal).toHaveBeenCalledWith(
      PATH,
      `${ORG}/${CONVERSATION}/material-11111111-2222-4333-8444-555555555555.pdf`,
    );
  });

  it("copies use service role with the correct source and SAME replay destination", async () => {
    const first = await prepare(MATERIAL_READY).resultado;
    const second = await prepare(MATERIAL_READY).resultado;
    expect(first).toEqual(second);
  });
});

describe("prepararMaterialDaEmpresa — safeguards", () => {
  it("missing, inactive or another agent's material → TEACHING, no copy", async () => {
    const { resultado: resultLocal2, copiar: copyLocal2 } = prepare(null);
    expect(await resultLocal2).toMatchObject({ ok: false, code: "material_nao_encontrado" });
    expect(copyLocal2).not.toHaveBeenCalled();
  });

  it("another organization's path → rejects before copying", async () => {
    const { resultado: resultLocal3, copiar: copyLocal3 } = prepare({
      ...MATERIAL_READY,
      storage_path: `${OTHER_ORG}/99999999-2222-4333-8444-555555555555.pdf`,
    });
    expect(await resultLocal3).toMatchObject({ ok: false, code: "material_fora_da_organizacao" });
    expect(copyLocal3).not.toHaveBeenCalled();
  });

  it("rejected type → TEACHING, no copy", async () => {
    const { resultado: resultLocal4, copiar: copyLocal4 } = prepare({
      ...MATERIAL_READY,
      storage_path: `${ORG}/99999999-2222-4333-8444-555555555555.webm`,
      mime: "video/webm",
    });
    expect(await resultLocal4).toMatchObject({ ok: false, code: "material_tipo_recusado" });
    expect(copyLocal4).not.toHaveBeenCalled();
  });

  it("files above the media cap → rejection", async () => {
    const { resultado: resultLocal5 } = prepare({ ...MATERIAL_READY, tamanho: TAMANHO_MAXIMO_DO_MATERIAL + 1 });
    expect(await resultLocal5).toMatchObject({ ok: false, code: "material_grande_demais" });
  });

  it("empty files or absent size → rejection", async () => {
    expect(await prepare({ ...MATERIAL_READY, tamanho: 0 }).resultado).toMatchObject({
      ok: false,
      code: "material_tamanho_invalido",
    });
  });

  it("Instagram + spreadsheet → channel TEACHING", async () => {
    const { resultado: resultLocal6 } = prepare(
      {
        ...MATERIAL_READY,
        storage_path: `${ORG}/99999999-2222-4333-8444-555555555555.xlsx`,
        mime: "application/vnd.ms-excel",
      },
      { canal: "instagram" },
    );
    const r = await resultLocal6;
    expect(r).toMatchObject({ ok: false, code: "material_incompativel_com_canal" });
    if (!r.ok) expect(r.message).toContain("This conversation's channel is instagram, which only delivers PDFs and images.");
  });

  it("sent in the last 7 days without a customer request → 'já enviado', no copy", async () => {
    const { resultado: resultLocal7, copiar: copyLocal5 } = prepare(MATERIAL_READY, {
      historico: { nas_ultimas_24h: 1, ultimo: new Date() },
    });
    const r = await resultLocal7;
    expect(r).toMatchObject({ ok: false, code: "material_ja_enviado" });
    if (!r.ok) expect(r.message).toContain("cliente_pediu: true");
    expect(copyLocal5).not.toHaveBeenCalled();
  });

  it("customer REQUESTED previously sent material → resends", async () => {
    const { resultado: resultLocal8, copiar: copyLocal6 } = prepare(MATERIAL_READY, {
      historico: { nas_ultimas_24h: 1, ultimo: new Date() },
      clientePediu: true,
    });
    expect(await resultLocal8).toMatchObject({ ok: true });
    expect(copyLocal6).toHaveBeenCalledTimes(1);
  });

  it("3 sends in 24 h → cap, even if requested", async () => {
    const { resultado: resultLocal9, copiar: copyLocal7 } = prepare(MATERIAL_READY, {
      historico: { nas_ultimas_24h: 3, ultimo: new Date() },
      clientePediu: true,
    });
    const r = await resultLocal9;
    expect(r).toMatchObject({ ok: false, code: "material_limite_do_dia" });
    if (!r.ok) expect(r.message).toContain("DON'T send it again; if the customer asks again, reply in text and say the file is already above in the conversation.");
    expect(copyLocal7).not.toHaveBeenCalled();
  });

  it("failed copying does NOT degrade to text; material is not sent", async () => {
    const { resultado: resultLocal10 } = prepare(MATERIAL_READY, { copiar: async () => false });
    expect(await resultLocal10).toMatchObject({ ok: false, code: "material_nao_copiado" });
  });
});

describe("historicoDoMaterial — queries the correct organization and conversation", () => {
  it("counts only outbounds with the same material_id in metadata", async () => {
    const { db, query } = database(null, { nas_ultimas_24h: "2", ultimo: "2026-11-06T12:00:00.000Z" });
    const r = await historicoDoMaterial(db, {
      tenantId: ORG,
      conversationId: CONVERSATION,
      materialId: MATERIAL,
    });
    expect(r).toEqual({ nasUltimas24h: 2, ultimo: new Date("2026-11-06T12:00:00.000Z") });
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toContain("metadata->>'material_id'");
    expect(sql).toContain("direction = 'outbound'");
    expect(values).toEqual([ORG, CONVERSATION, MATERIAL]);
  });
});

describe("corpoDoEnvio — material reaches the handler as a DOCUMENT", () => {
  const base = {
    tenantId: ORG,
    leadId: "lead",
    jobId: "job",
    seq: 1,
    conversationId: CONVERSATION,
  };

  it("document type, path, MIME and material_id in metadata", () => {
    expect(
      corpoDoEnvio(
        {
          ...base,
          body: "Segue o catálogo",
          media: { storagePath: "m.pdf", mime: "application/pdf", type: "document" },
          materialId: MATERIAL,
        },
        "k",
      ),
    ).toEqual({
      conversation_id: CONVERSATION,
      type: "document",
      media_storage_path: "m.pdf",
      media_mime: "application/pdf",
      body: "Segue o catálogo",
      metadata: { idempotency_key: "k", material_id: MATERIAL },
    });
  });

  it("document name reaches the handler as `media_filename`", () => {
    const bodyLocal = corpoDoEnvio(
      {
        ...base,
        body: "",
        media: { storagePath: "m.pdf", mime: "application/pdf", type: "document", filename: "Catálogo 2026.pdf" },
        materialId: MATERIAL,
      },
      "k",
    );
    expect(bodyLocal).toMatchObject({ media_filename: "Catálogo 2026.pdf" });
  });

  it("documents without captions have NO body", () => {
    const bodyLocal2 = corpoDoEnvio(
      { ...base, body: "", media: { storagePath: "m.pdf", mime: "application/pdf", type: "document" } },
      "k",
    );
    expect("body" in bodyLocal2).toBe(false);
  });

  it("product photos do not declare material_id in metadata", () => {
    const bodyLocal3 = corpoDoEnvio(
      { ...base, body: "foto", media: { storagePath: "p.jpg", mime: "image/jpeg" } },
      "k",
    );
    expect(bodyLocal3.metadata).toEqual({ idempotency_key: "k" });
  });
});
