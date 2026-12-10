import { describe, expect, it } from "vitest";

import { readInstallationSnapshot } from "@/lib/installation/snapshot";

type Row = Record<string, unknown>;

function clientFake(tables: Record<string, Row[]>) {
  function query(name: string) {
    let rows = [...(tables[name] ?? [])];
    const api: Record<string, unknown> = {
      select: () => api,
      order: () => api,
      eq: (col: string, val: unknown) => {
        rows = rows.filter((l) => l[col] === val);
        return api;
      },
      is: (col: string, val: unknown) => {
        rows = rows.filter((l) => (val === null ? l[col] == null : l[col] === val));
        return api;
      },
      not: (col: string, _op: string, val: unknown) => {
        rows = rows.filter((l) => (val === null ? l[col] != null : l[col] !== val));
        return api;
      },


      limit: (n: number) => {
        rows = rows.slice(0, n);
        return api;
      },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    };

    (api as { then: unknown }).then = (r: (v: unknown) => unknown) =>
      r({ data: rows, error: null });
    return api;
  }
  return { from: (name: string) => query(name) } as never;
}

const ORG = "11111111-1111-4111-8111-111111111111";

function tables(credentials: Row[]): Record<string, Row[]> {
  return {
    organizations: [
      { id: ORG, display_name: "Minha Empresa", settings: { llm: { provider: "anthropic" } } },
    ],
    ai_provider_credentials: credentials,
    ai_models: [
      { provider: "anthropic", model_id: "claude-sonnet-5", is_default_for_provider: true, deprecated_at: null },
    ],
    crm_pipelines: [{ organization_id: ORG, id: "f1", name: "Orders", is_default: true, is_archived: false }],
  };
}

const CRED = {
  organization_id: ORG,
  provider: "anthropic",
  is_active: true,
  id: "c1",
  label: "Chave do onboarding",
  api_key_last4: "ygAA",
};

const WITHOUT_ENVIRONMENT = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" };

describe("installation snapshot", () => {
  it("confirmed credential is the organization key", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(tables([{ ...CRED, validated_at: "2026-08-13T00:00:00Z" }])),
      orgId: ORG,
      ambiente: WITHOUT_ENVIRONMENT,
    });
    expect(r.inteligencia.origemDaChave).toBe("org");
    expect(r.inteligencia.chaveEmVerificacao).toBe(false);
    expect(r.inteligencia.chaveDaOrg?.final).toBe("ygAA");

    expect(r.inteligencia.chaveDaOrg?.id).toBe("c1");
  });

  it("newly registered credential is NOT 'nenhuma': being checked", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(tables([{ ...CRED, validated_at: null }])),
      orgId: ORG,
      ambiente: WITHOUT_ENVIRONMENT,
    });
    expect(r.inteligencia.chaveEmVerificacao).toBe(true);


    expect(r.inteligencia.origemDaChave).not.toBe("org");
  });

  it("without credentials, installation key applies", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(tables([])),
      orgId: ORG,
      ambiente: { ...WITHOUT_ENVIRONMENT, ANTHROPIC_API_KEY: "sk-ant-xxx" },
    });
    expect(r.inteligencia.origemDaChave).toBe("instalacao");
    expect(r.inteligencia.chaveEmVerificacao).toBe(false);
  });

  it("without any key, snapshot admits absence", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(tables([])),
      orgId: ORG,
      ambiente: WITHOUT_ENVIRONMENT,
    });
    expect(r.inteligencia.origemDaChave).toBe("nenhuma");
    expect(r.inteligencia.chaveEmVerificacao).toBe(false);
    expect(r.inteligencia.prontaParaPublicar).toBe(false);
  });

  it("ANOTHER provider's credential does not count as this installation's key", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(
        tables([{ ...CRED, provider: "openai", validated_at: "2026-08-13T00:00:00Z" }]),
      ),
      orgId: ORG,
      ambiente: WITHOUT_ENVIRONMENT,
    });
    expect(r.inteligencia.origemDaChave).toBe("nenhuma");
    expect(r.inteligencia.chaveEmVerificacao).toBe(false);
  });

  it("disabled credential does not count, even as 'em verificação'", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(tables([{ ...CRED, is_active: false, validated_at: null }])),
      orgId: ORG,
      ambiente: WITHOUT_ENVIRONMENT,
    });
    expect(r.inteligencia.chaveEmVerificacao).toBe(false);
    expect(r.inteligencia.origemDaChave).toBe("nenhuma");
  });

  it("installer placeholder name is recognized as unnamed", async () => {
    const r = await readInstallationSnapshot({
      supabase: clientFake(tables([])),
      orgId: ORG,
      ambiente: WITHOUT_ENVIRONMENT,
    });
    expect(r.empresa.aindaSemNomeProprio).toBe(true);
  });
});
