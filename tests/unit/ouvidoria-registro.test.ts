import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));


const { moduloLigado: moduleEnabled } = vi.hoisted(() => ({ moduloLigado: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: moduleEnabled }));

import type { SupabaseClient } from "@supabase/supabase-js";

import { lerManifestacao } from "@/lib/ouvidoria/leitura";
import { gerarProtocolo, registrarManifestacao } from "@/lib/ouvidoria/registro";
import { OUTRA_ORG, ORG_ID, makeDb } from "@/tests/helpers/stages-db-double";

const CONTACT = "55555555-5555-4555-8555-555555555555";
const ENABLED = { ouvidoria: { ativa: true } };

function deps(db: ReturnType<typeof makeDb>, organizationId = ORG_ID) {
  return { supabase: db.client as unknown as SupabaseClient, organizationId };
}

function withContact(db: ReturnType<typeof makeDb>, org = ORG_ID) {
  db.tabelas.contacts.push({ id: CONTACT, organization_id: org, display_name: "Quem reclamou" });
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
  moduleEnabled.mockResolvedValue(true);
});

describe("generateProtocol — the number is from the server", () => {
  it("follows OUV-YYYYMMDD-XXXXXXXX, with the day in UTC", () => {
    const protocol = gerarProtocolo(new Date("2026-10-28T23:30:00-03:00"), () =>
      Buffer.from([0x0a, 0x1b, 0x2c, 0x3d]),
    );



    expect(protocol).toBe("OUV-20261029-0A1B2C3D");
    expect(protocol).toMatch(/^OUV-\d{8}-[0-9A-F]{8}$/);
  });

  it("two protocols in a row are not the same number", () => {
    expect(gerarProtocolo()).not.toBe(gerarProtocolo());
  });
});

describe("registerManifestation — the line is born with the server protocol", () => {
  it("records the manifestation with protocol generated here, status received", async () => {
    const db = makeDb({ organizationSettings: ENABLED });

    const result = await registrarManifestacao(deps(db), {
      texto: "  O pedido nunca chegou e ninguém respondeu.  ",
      canal: "whatsapp",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifestacao.protocolo).toMatch(/^OUV-\d{8}-[0-9A-F]{8}$/);
    expect(result.manifestacao.status).toBe("recebida");
    expect(result.manifestacao.createdAt).toEqual(expect.any(String));



    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]!.table).toBe("ouvidoria_manifestacoes");
    expect(db.escritas[0]!.patch).toEqual({
      organization_id: ORG_ID,
      protocolo: result.manifestacao.protocolo,
      canal: "whatsapp",
      texto: "O pedido nunca chegou e ninguém respondeu.",
      contact_id: null,
      status: "recebida",
    });
  });

  it("⭐ protocol coming from the client is REFUSED, and nothing is recorded", async () => {
    const db = makeDb({ organizationSettings: ENABLED });

    const result = await registrarManifestacao(deps(db), {
      texto: "Quero reclamar do atendimento.",
      canal: "web",

      protocolo: "OUV-20260101-00000000",
    });

    expect(result).toEqual({ ok: false, erro: "validacao" });
    expect(db.escritas).toHaveLength(0);
  });

  it("⭐ registering DOES NOT create business in the funnel — nor does it read the funnel", async () => {
    const db = makeDb({ organizationSettings: ENABLED, leads: [] });
    db.tabelas.crm_stages.push({ id: "e1", organization_id: ORG_ID, pipeline_id: "p1" });

    const result = await registrarManifestacao(deps(db), {
      texto: "A entrega atrasou duas semanas.",
      canal: "telefone",
    });

    expect(result.ok).toBe(true);

    const tablesWrites = db.escritas.map((e) => e.table);
    expect(tablesWrites).toEqual(["ouvidoria_manifestacoes"]);
    expect(db.tabelas.crm_leads).toHaveLength(0);
    expect(db.tabelas.crm_lead_activities).toHaveLength(0);

    expect(db.rpcs).toHaveLength(0);
  });

  it("module turned off (or without the key) does not register anything", async () => {
    for (const settings of [null, {}, { ouvidoria: { ativa: false } }, { ouvidoria: { ativa: "true" } }]) {
      const db = makeDb({ organizationSettings: settings });
      const result = await registrarManifestacao(deps(db), {
        texto: "Reclamação de um módulo desligado.",
        canal: "web",
      });


      expect(result).toEqual({ ok: false, erro: "modulo_desligado" });
      expect(db.escritas).toHaveLength(0);
    }
  });

  it("⭐ module NOT installed: the switched on does not take the insert to a table that does not exist", async () => {
    moduleEnabled.mockResolvedValue(false);
    const db = makeDb({ organizationSettings: ENABLED });

    const result = await registrarManifestacao(deps(db), {
      texto: "Reclamação numa instalação sem o módulo.",
      canal: "whatsapp",
    });

    expect(result).toEqual({ ok: false, erro: "modulo_desligado" });
    expect(db.escritas).toHaveLength(0);
    expect(moduleEnabled).toHaveBeenCalledWith(db.client, "ouvidoria");
  });

  it("empty text, invented channel and text above the ceiling are validation", async () => {
    const db = makeDb({ organizationSettings: ENABLED });

    for (const entry of [
      { texto: "   ", canal: "whatsapp" },
      { texto: "ok", canal: "pombo-correio" },
      { texto: "x".repeat(20001), canal: "whatsapp" },
      { texto: "ok", canal: "whatsapp", status: "concluida" },
      {},
    ]) {
      await expect(registrarManifestacao(deps(db), entry)).resolves.toEqual({
        ok: false,
        erro: "validacao",
      });
    }
    expect(db.escritas).toHaveLength(0);
  });

  it("contact from ANOTHER organization is not accepted as the author of the report", async () => {
    const db = withContact(makeDb({ organizationSettings: ENABLED }), OUTRA_ORG);

    const result = await registrarManifestacao(deps(db), {
      texto: "Relato com contato do vizinho.",
      canal: "web",
      contactId: CONTACT,
    });

    expect(result).toEqual({ ok: false, erro: "contato_invalido" });
    expect(db.escritas).toHaveLength(0);
  });

  it("organization's own contact is recorded on the line", async () => {
    const db = withContact(makeDb({ organizationSettings: ENABLED }));

    const result = await registrarManifestacao(deps(db), {
      texto: "Relato identificado.",
      canal: "presencial",
      contactId: CONTACT,
    });

    expect(result.ok).toBe(true);
    expect(db.escritas[0]!.patch).toMatchObject({ contact_id: CONTACT });
  });

  it("protocol collision repeats ONCE, with new number", async () => {
    const db = makeDb({
      organizationSettings: ENABLED,
      writeError: (n) => (n === 1 ? { code: "23505", message: "duplicate key value" } : null),
    });

    const result = await registrarManifestacao(deps(db), {
      texto: "Duas manifestações no mesmo segundo.",
      canal: "whatsapp",
    });

    expect(result.ok).toBe(true);
    const protocolos = db.escritas.map((e) => (e.patch as Record<string, unknown>).protocolo);
    expect(protocolos).toHaveLength(2);
    expect(protocolos[0]).not.toBe(protocolos[1]);
  });

  it("bank error returns `erro_ao_gravar` — never launches during the channel shift", async () => {
    const db = makeDb({
      organizationSettings: ENABLED,
      writeError: () => ({ code: "08006", message: "connection failure" }),
    });

    await expect(
      registrarManifestacao(deps(db), { texto: "Relato durante queda do banco.", canal: "web" }),
    ).resolves.toEqual({ ok: false, erro: "erro_ao_gravar" });
  });
});

describe("readManifestacao — organization is the key, always", () => {
  const MANIFESTATION = {
    id: "66666666-6666-4666-8666-666666666666",
    organization_id: OUTRA_ORG,
    protocolo: "OUV-20261028-ABCD1234",
    canal: "whatsapp",
    texto: "Relato sigiloso da empresa vizinha.",
    contact_id: null,
    status: "recebida",
    created_at: "2026-10-28T12:00:00.000Z",
    updated_at: "2026-10-28T12:00:00.000Z",
  };

  it("⭐ another organization DOES NOT read the neighbor’s statement", async () => {
    const db = makeDb({ manifestacoes: [MANIFESTATION] });

    await expect(lerManifestacao(deps(db, ORG_ID), MANIFESTATION.id)).resolves.toEqual({
      ok: false,
      erro: "nao_encontrada",
    });

    await expect(lerManifestacao(deps(db, OUTRA_ORG), MANIFESTATION.id)).resolves.toMatchObject({
      ok: true,
    });
  });

  it("id that is not uuid responds `nao_encontrada`, without consulting the bank", async () => {
    const db = makeDb({ manifestacoes: [MANIFESTATION] });

    await expect(lerManifestacao(deps(db), "1")).resolves.toEqual({
      ok: false,
      erro: "nao_encontrada",
    });
    expect(db.escritas).toHaveLength(0);
  });

  it("the read line returns the text and protocol, with the optional null contact", async () => {
    const db = makeDb({ manifestacoes: [MANIFESTATION] });

    const result = await lerManifestacao(deps(db, OUTRA_ORG), MANIFESTATION.id);

    expect(result).toEqual({
      ok: true,
      manifestacao: {
        id: MANIFESTATION.id,
        protocolo: "OUV-20261028-ABCD1234",
        canal: "whatsapp",
        texto: "Relato sigiloso da empresa vizinha.",
        contactId: null,
        status: "recebida",
        createdAt: "2026-10-28T12:00:00.000Z",
        updatedAt: "2026-10-28T12:00:00.000Z",
      },
    });
  });
});
