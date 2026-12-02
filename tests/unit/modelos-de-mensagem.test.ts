import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";
import { preencherModeloDeMensagem } from "@/lib/operacao/modelos-de-mensagem";
import { ORG_ID, makeDb } from "@/tests/helpers/stages-db-double";

const TOKEN: Actor = { type: "api_token", id: "tok-1" };

function deps(db: ReturnType<typeof makeDb>): DepsDaOperacao {
  return {
    supabase: db.client as unknown as SupabaseClient,
    organizationId: ORG_ID,
    actor: TOKEN,
    requestId: "req-1",
  };
}

function withTemplate(body: string, contact?: Record<string, unknown>) {
  const db = makeDb();
  (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
    {
      id: "t-boasvindas",
      organization_id: ORG_ID,
      owner_user_id: null,
      title: "Boas-vindas",
      body: body,
    },
  ];
  (db.tabelas as unknown as Record<string, unknown[]>).contacts = contact ? [contact] : [];
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("fill in template — {{name}} using the contactName ruler", () => {
  it("⭐ {{name}} resolves to display_name when the WhatsApp contact has a null name", async () => {
    const contact = {
      id: "c-wpp",
      organization_id: ORG_ID,
      name: null,
      display_name: "Marcos Silva",
      phone_number: "+5511999998888",
      email: null,
    };
    const db = withTemplate("Olá {{nome}}, tudo bem?", contact);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t-boasvindas",
      contactId: "c-wpp",
    });

    expect(r.texto).toBe("Olá Marcos Silva, tudo bem?");
    expect(r.lacunas).toEqual([]);
  });

  it("when name exists, it beats display_name (same ruler as contactName)", async () => {
    const contact = {
      id: "c-misto",
      organization_id: ORG_ID,
      name: "Marcos",
      display_name: "Máquina do Zé",
      phone_number: "+5511999998888",
      email: null,
    };
    const db = withTemplate("Olá {{nome}}, tudo bem?", contact);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t-boasvindas",
      contactId: "c-misto",
    });

    expect(r.texto).toBe("Olá Marcos, tudo bem?");
    expect(r.lacunas).toEqual([]);
  });

  it("null name and empty display_name: {{nome}} becomes a gap, not an empty hidden string", async () => {


    const contact = {
      id: "c-sem-nome",
      organization_id: ORG_ID,
      name: null,
      display_name: "Contato 543134@lid",
      phone_number: "+5511999998888",
      email: null,
    };
    const db = withTemplate("Olá {{nome}}, tudo bem?", contact);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t-boasvindas",
      contactId: "c-sem-nome",
    });

    expect(r.texto).toBe("Olá , tudo bem?");
    expect(r.lacunas).toEqual(["nome"]);
  });

  it("with reservation text, the empty name leaves the reservation and does not become a gap", async () => {
    const contact = {
      id: "c-sem-nome",
      organization_id: ORG_ID,
      name: null,
      display_name: "Contato 543134@lid",
      phone_number: "+5511999998888",
      email: null,
    };
    const db = withTemplate('Olá {{nome|"aluno"}}, tudo bem?', contact);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t-boasvindas",
      contactId: "c-sem-nome",
    });

    expect(r.texto).toBe("Olá aluno, tudo bem?");
    expect(r.lacunas).toEqual([]);
  });

  it("{{saudacao}} without the moment of sending it comes back intact — and it is empty, as it was when it came out empty", async () => {
    const contact = {
      id: "c-misto",
      organization_id: ORG_ID,
      name: "Marcos",
      display_name: null,
      phone_number: "+5511999998888",
      email: null,
    };
    const db = withTemplate("{{saudacao}}, {{nome}}!", contact);

    const r = await preencherModeloDeMensagem(deps(db), {
      templateId: "t-boasvindas",
      contactId: "c-misto",
    });

    expect(r.texto).toBe("{{saudacao}}, Marcos!");
    expect(r.lacunas).toEqual(["saudacao"]);
  });
});
