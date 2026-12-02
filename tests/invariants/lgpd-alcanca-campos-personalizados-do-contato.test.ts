import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

import {
  aplicarDiagnostico,
  autoriaDoAgente,
  CHAVES_DO_DIAGNOSTICO,
} from "@/lib/contacts/diagnostico-do-contato";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "0206cf00-0000-4000-8000-00000000000a";
const VIA_CASCATA = "0206cf00-2222-4000-8000-000000000001";
const VIA_ROUTE = "0206cf00-2222-4000-8000-000000000002";
const NEIGHBOR = "0206cf00-2222-4000-8000-000000000003";
const WITH_DIAGNOSIS = "0206cf00-2222-4000-8000-000000000004";


const DIAGNOSIS = aplicarDiagnostico(
  { link_site: "exemplo.com.br" },
  { segmento: "", cnpj: "", resumo: "", oferta: "", observacoes: "" },
  {
    segmento: "Clínica odontológica",
    cnpj: "11.222.333/0001-81",
    resumo: "Agenda com buracos às terças.",
    oferta: "Lembrete de consulta pelo WhatsApp.",
    observacoes: "A dona atende à tarde.",
  },
  autoriaDoAgente("0206cf00-3333-4000-8000-000000000001"),
);


const CPF = "529.982.247-25";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'lgpd-campos-0206', 'LGPD Campos', 'LGPD Campos')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name, custom_fields) values
      ('${VIA_CASCATA}', '${ORG}', 'Maria Silva',  '{"documento":"${CPF}","convenio":"Unimed"}'::jsonb),
      ('${VIA_ROUTE}',    '${ORG}', 'Joao Pereira', '{"documento":"${CPF}","convenio":"Unimed"}'::jsonb),
      ('${NEIGHBOR}',     '${ORG}', 'Ana Souza',    '{"documento":"${CPF}","convenio":"Unimed"}'::jsonb),
      ('${WITH_DIAGNOSIS}', '${ORG}', 'Clínica Sorriso', '${JSON.stringify(DIAGNOSIS).replace(/'/g, "''")}'::jsonb)
      on conflict (id) do nothing;
  `);
});

function fields(contact: string): string {
  return sql(`select custom_fields::text from public.contacts where id = '${contact}';`);
}

describe("anonymization reaches contacts.custom_fields", () => {
  it("BEFORE: the document is readable in all three (positive control)", () => {


    for (const c of [VIA_CASCATA, VIA_ROUTE, NEIGHBOR]) {
      expect(fields(c)).toContain(CPF);
    }
  });

  it("⭐ by CASCADE: anonymize clears custom fields", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${VIA_CASCATA}', gen_random_uuid());`);
    expect(fields(VIA_CASCATA)).toBe("{}");


    expect(
      sql(`select is_anonymized::text from public.contacts where id = '${VIA_CASCATA}';`),
    ).toBe("true");
  });

  it("⭐ by DIRECT ROUTE: the same UPDATE from /api/v1/lgpd/anonymize also cleans", () => {
    sql(`
      update public.contacts set
        name = null,
        display_name = 'Contato Anonimizado #0206',
        email = null,
        phone_number = null,
        cpf_encrypted = null,
        cpf_hash = null,
        birthdate = null,
        is_anonymized = true,
        anonymized_at = now(),
        updated_at = now()
      where id = '${VIA_ROUTE}';
    `);
    expect(fields(VIA_ROUTE)).toBe("{}");
  });

  it("⭐ company diagnosis (all scheme keys) disappears during anonymization", () => {

    const before = JSON.parse(fields(WITH_DIAGNOSIS)) as Record<string, unknown>;
    for (const key of Object.values(CHAVES_DO_DIAGNOSTICO)) {
      expect(before, `a fixture não gravou ${key}`).toHaveProperty(key);
    }
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${WITH_DIAGNOSIS}', gen_random_uuid());`);
    expect(fields(WITH_DIAGNOSIS)).toBe("{}");
  });

  it("normal editing PRESERVES fields — trigger is not a general eraser", () => {


    sql(`update public.contacts set name = 'Ana Souza Lima' where id = '${NEIGHBOR}';`);
    expect(fields(NEIGHBOR)).toContain(CPF);
  });

  it("anonymizing a contact does not touch the neighbor's field", () => {
    expect(fields(NEIGHBOR)).toContain("Unimed");
  });

  it("the column rejects value that is not an object", () => {


    expect(() =>
      sql(`update public.contacts set custom_fields = '[]'::jsonb where id = '${NEIGHBOR}';`),
    ).toThrow();
  });
});
