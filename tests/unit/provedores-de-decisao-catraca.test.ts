import { readFileSync } from "node:fs";

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { PROVIDERS, versionCreateSchema } from "@/lib/ai/agents/validation";
import {
  ehProvedorDeDecisao,
  ehProvedorSuportado,
  IDS_COM_CHAVE,
  IDS_DE_PROVEDOR,
  IDS_DE_PROVEDOR_DE_DECISAO,
  PROVEDORES,
  PROVEDORES_DE_DECISAO,
} from "@/lib/ai/pontos/provedores";
import { buildModel } from "@/lib/ai/runtime/agent";
import { POST as reconciliarAgente } from "@/app/api/v1/ai/agents/[id]/reconcile/route";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "actor", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: null, error: null }) };
    for (const m of ["from", "select", "eq"]) chain[m] = () => chain;
    return chain;
  },
}));

const DECISION = PROVEDORES_DE_DECISAO.map((p) => p.id);

function reconcile(provider: string) {
  return reconciliarAgente(
    new NextRequest("http://localhost/api/v1/ai/agents/x/reconcile", {
      method: "POST",
      body: JSON.stringify({
        channel_id: "22222222-2222-4222-8222-222222222222",
        provider,
        model: "jev-1.13.0",
        credential_id: null,
      }),
    }),
    { params: Promise.resolve({ id: "33333333-3333-4333-8333-333333333333" }) },
  );
}

describe("Jev is declared as decision provider (positive control)", () => {
  it("the sister list has Jev, and the union includes him", () => {

    expect(DECISION).toContain("typesafe");
    expect(IDS_DE_PROVEDOR_DE_DECISAO).toContain("typesafe");
    expect(IDS_COM_CHAVE).toContain("typesafe");
    expect(ehProvedorDeDecisao("typesafe")).toBe(true);
    expect(ehProvedorDeDecisao("anthropic")).toBe(false);
  });

  it("the union is exactly the two lists, with no overlap", () => {
    const language = PROVEDORES.map((p) => p.id as string);
    expect(DECISION.filter((id) => language.includes(id))).toEqual([]);
    expect([...IDS_COM_CHAVE].sort()).toEqual([...language, ...DECISION].sort());
  });
});

describe.each(DECISION)("%s is never a conversation model", (id) => {
  it("not on the chat list", () => {
    expect(PROVEDORES.map((p) => p.id as string)).not.toContain(id);
    expect([...IDS_DE_PROVEDOR] as string[]).not.toContain(id);


    expect(ehProvedorSuportado(id)).toBe(false);
  });

  it("the production registry doesn't know how to instantiate it as a LanguageModel", () => {
    expect(createDefaultRegistry()[id]).toBeUndefined();
  });

  it("the test runtime (Agent Test tab) refuses it", () => {
    expect(() => buildModel(id, "k", "jev-1.13.0")).toThrow(/unsupported_provider/);
  });

  it("agent version schema refuses it", () => {
    expect([...PROVIDERS] as string[]).not.toContain(id);
    const r = versionCreateSchema.safeParse({
      system_prompt: "Você é um atendente útil e cordial.",
      provider: id,
      model: "jev-1.13.0",
      credential_id: null,
      channel_session_id: null,
    });
    expect(r.success).toBe(false);
  });

  it("legacy agent reconciliation refuses validation", async () => {
    expect((await reconcile(id)).status).toBe(422);

    expect((await reconcile("anthropic")).status).toBe(404);
  });
});

describe("only the KEY surfaces require union", () => {
  const SYMBOLS_OF_UNION =
    /\b(PROVEDORES_COM_CHAVE|IDS_COM_CHAVE|PROVEDORES_DE_DECISAO|IDS_DE_PROVEDOR_DE_DECISAO|ProvedorComChave|ehProvedorDeDecisao)\b/;

  const DECLARED = [
    "lib/ai/pontos/provedores.ts",
    "lib/ai/provider-validators.ts",
    "lib/ai/log-invocation.ts",
    "lib/ai/decisao/credencial.ts",
    "app/api/v1/ai/jev/route.ts",
    "app/app/ai/providers/_components/CartaoDoJev.tsx",
    "app/api/v1/ai/credentials/route.ts",
    "hooks/ai/useCredentials.ts",
    "app/api/v1/ai/credentials/[id]/route.ts",
    "lib/ai/credenciais/guardar.ts",

    "lib/ai/credentials.ts",
    "app/app/ai/credentials/_components/AddCredentialDialog.tsx",
    "app/app/ai/credentials/_components/CredentialCard.tsx",
    "app/app/ai/credentials/_components/CredentialsList.tsx",
    "app/app/ai/credentials/_components/RotateCredentialDialog.tsx",


    "lib/legal/operador.ts",
  ].sort();

  const use = arquivosDeCodigo(["app", "lib", "components", "hooks", "workers"])
    .map(caminhoRelativo)
    .filter((path) => SYMBOLS_OF_UNION.test(readFileSync(path, "utf8")))
    .sort();

  it("the scan sees the code (positive control)", () => {
    expect(use).toContain("lib/ai/pontos/provedores.ts");
  });

  it("no one outside the declared list uses the union", () => {
    expect(
      use.filter((c) => !DECLARED.includes(c)),
      "arquivo novo pediu a lista que inclui o Jev. Se ele escolhe modelo de CONVERSA, use PROVEDORES; " +
        "se lida só com chave, declare-o aqui com a razão",
    ).toEqual([]);
  });

  it("no one gives the union another name (the nickname would escape scanning)", () => {
    const APELIDO =
      /\btype\s+\w+(?:<[^>]*>)?\s*=[^;]*\b(?:ProvedorComChave|PROVEDORES_COM_CHAVE|IDS_COM_CHAVE|PROVEDORES_DE_DECISAO|IDS_DE_PROVEDOR_DE_DECISAO)\b|\bexport\s+(?:const|let)\s+\w+\s*(?::[^=]+)?=\s*(?:PROVEDORES_COM_CHAVE|IDS_COM_CHAVE|PROVEDORES_DE_DECISAO|IDS_DE_PROVEDOR_DE_DECISAO)\b|\b(?:ProvedorComChave|PROVEDORES_COM_CHAVE|IDS_COM_CHAVE|PROVEDORES_DE_DECISAO|IDS_DE_PROVEDOR_DE_DECISAO)\s+as\s+\w+/;

    for (const apelido of [
      "export type Provider = ProvedorComChave;",
      "export const TODOS = PROVEDORES_COM_CHAVE;",
      "export { PROVEDORES_DE_DECISAO as X };",
    ]) {
      expect(APELIDO.test(apelido), apelido).toBe(true);
    }
    expect(APELIDO.test("const provedor = PROVEDORES_COM_CHAVE.find((p) => p.id === x);")).toBe(false);
    const apelidam = use.filter(
      (c) => c !== "lib/ai/pontos/provedores.ts" && APELIDO.test(readFileSync(c, "utf8")),
    );
    expect(apelidam, "use o nome da lista (ProvedorComChave), não um apelido").toEqual([]);
  });

  it("every statement is still true (the list does not rot)", () => {
    expect(DECLARED.filter((c) => !use.includes(c))).toEqual([]);
  });

  it("the screens that choose conversation model derive from PROVIDERS", () => {
    for (const path of [
      "app/onboarding/setup-ai/_inteligencia.tsx",
      "app/app/ai/agents/[id]/_components/AgentForm.tsx",
      "app/actions/onboarding/chaveDaIa.ts",
    ]) {
      const source = readFileSync(path, "utf8");
      expect(source, path).toMatch(/\b(PROVEDORES|IDS_DE_PROVEDOR)\b/);
      expect(SYMBOLS_OF_UNION.test(source), path).toBe(false);
    }
  });
});
