import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { CONVERSATION_PROVIDERS, DECISION_PROVIDERS } from "@/lib/ai/pontos/provedores";
import { SERVICE_PROVIDERS } from "@/lib/ai/pontos/provedores-de-servico";
import {
  clausulaDeTransferenciaInternacional,
  CONSULTA_DOS_PAISES_EM,
  provedoresAtivosDaInstalacao,
} from "@/lib/legal/operador";

function dbOfCredentials(
  rows: Array<{ provider: string; is_active?: boolean; validated_at?: string | null }>,
  error: { message: string } | null = null,
): SupabaseClient {
  let onlyActiveItems = false;
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      if (column === "is_active") onlyActiveItems = value === true;
      return query;
    },
    not: async (column: string, operator: string, value: unknown) => {
      if (error) return { data: null, error: error };
      if (column !== "validated_at" || operator !== "is" || value !== null) {
        throw new Error(`filtro inesperado: not(${column}, ${operator}, ${value})`);
      }
      const activeItems = rows.filter(
        (row) => (!onlyActiveItems || row.is_active === true) && (row.validated_at ?? null) !== null,
      );
      return { data: activeItems.map((row) => ({ provider: row.provider })), error: null };
    },
  };
  return { from: () => query } as unknown as SupabaseClient;
}

describe("clausulaDeTransferenciaInternacional — text from active providers", () => {
  it("two active providers: names BOTH countries with date, excludes inactive ones", () => {
    const text = clausulaDeTransferenciaInternacional(["anthropic", "google"]);



    expect(text).toContain("Anthropic (headquarters in the United States");
    expect(text).toContain("Google (headquarters in the United States");
    expect(text).toContain("headquarters were checked in the catalog on 13/11/2026");
    expect(text).toContain("ANPD Resolution CD/ANPD No. 19/2024");


    expect(text).not.toContain("OpenAI");
    expect(text).not.toContain("DeepSeek");
    expect(text).not.toContain("Requesty");
  });

  it("no active providers: clause states no AI transfer", () => {
    const text = clausulaDeTransferenciaInternacional([]);

    expect(text).toContain("With the AI turned off, no conversation data is sent to an AI provider.");
    expect(text).toContain("With the AI turned off, no conversation data is sent to an AI provider.");


    expect(text).not.toContain("nothing leaves the server");
    expect(text).not.toContain("processed by:");
  });

  it("provider without declared country appears with instruction to check its policy", () => {
    const text = clausulaDeTransferenciaInternacional(["requesty"]);

    expect(text).toContain("Requesty (doesn't declare the country; see the provider's policy)");
  });

  it("custom endpoint appears as operator's server, not foreign country", () => {
    const text = clausulaDeTransferenciaInternacional(["custom"]);

    expect(text).toContain("Custom provider (on the operator's server)");
    expect(text).not.toContain("United States");
  });

  it("FAILED read (null) does not become no transfer", () => {
    const text = clausulaDeTransferenciaInternacional(null);

    expect(text).toContain("It wasn't possible to confirm right now, from this installation's database, which AI providers are active; the current list is in AI Agent › Credentials. The CRM and the database are on the operator's server, in Brazil. As the controller, you must state in your policy the transfer mechanism you adopt (ANPD Resolution CD/ANPD No. 19/2024).");
    expect(text).not.toContain("With the AI turned off");
  });

  it("catalog order retained; duplicate id does not duplicate row", () => {
    const text = clausulaDeTransferenciaInternacional(["deepseek", "google", "deepseek"]);

    expect(text.indexOf("Google (headquarters in the United States")).toBeLessThan(
      text.indexOf("DeepSeek (China"),
    );
    expect(text.match(/DeepSeek \(China/g)).toHaveLength(1);
  });

  it("only Jev enabled: names TypeSafe AI company, never claims nothing leaves server", () => {


    const text = clausulaDeTransferenciaInternacional(["typesafe"]);

    expect(text).toContain("TypeSafe AI (headquarters in the United States");
    expect(text).not.toContain("Jev");
    expect(text).not.toContain("With the AI turned off");
    expect(text).not.toContain("nothing leaves the server");
  });

  it("voice service enabled: ElevenLabs appears without invented country", () => {
    const text = clausulaDeTransferenciaInternacional(["anthropic", "elevenlabs"]);

    expect(text).toContain("Anthropic (headquarters in the United States");
    expect(text).toContain("ElevenLabs (doesn't declare the country; see the provider's policy)");
  });

  it.each([...CONVERSATION_PROVIDERS, ...DECISION_PROVIDERS, ...SERVICE_PROVIDERS])(
    "gate: $id has declared country in catalog",
    (provider) => {


      expect(provider.pais).toBeTruthy();
    },
  );

  it("catalog date is ISO and appears as HEADQUARTERS verification", () => {
    expect(CONSULTA_DOS_PAISES_EM).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(clausulaDeTransferenciaInternacional(["anthropic"])).toContain(
      `The headquarters were checked in the catalog on ${CONSULTA_DOS_PAISES_EM.split("-").reverse().join("/")}.`,
    );


    expect(clausulaDeTransferenciaInternacional(["anthropic"])).not.toContain("provider's declaration");
  });
});

describe("provedoresAtivosDaInstalacao — record read by clause", () => {
  it("active validated credential + .env key in catalog order", async () => {
    const db = dbOfCredentials([
      { provider: "deepseek", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "anthropic", is_active: true, validated_at: "2026-11-02T10:00:00Z" },
    ]);

    const activeItems = await provedoresAtivosDaInstalacao(db, { OPENAI_API_KEY: "sk-teste" });

    expect(activeItems).toEqual(["anthropic", "openai", "deepseek"]);

    const text = clausulaDeTransferenciaInternacional(activeItems);
    expect(text).toContain("Anthropic (headquarters in the United States");
    expect(text).toContain("OpenAI (headquarters in the United States");
    expect(text).toContain("DeepSeek (China — provider's declaration, consulted on 12/11/2026)");
  });

  it("disabled or unvalidated credential stays OUT", async () => {
    const db = dbOfCredentials([
      { provider: "google", is_active: false, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "openrouter", is_active: true, validated_at: null },
    ]);

    expect(await provedoresAtivosDaInstalacao(db, {})).toEqual([]);
  });

  it("Jev and voice credentials enter after conversational providers", async () => {
    const db = dbOfCredentials([
      { provider: "elevenlabs", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "typesafe", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
      { provider: "google", is_active: true, validated_at: "2026-11-01T10:00:00Z" },
    ]);

    expect(await provedoresAtivosDaInstalacao(db, {})).toEqual(["google", "typesafe", "elevenlabs"]);
  });

  it("empty .env key is absent: installation template contract", async () => {
    const db = dbOfCredentials([]);

    expect(
      await provedoresAtivosDaInstalacao(db, { ANTHROPIC_API_KEY: "   ", OPENAI_API_KEY: "" }),
    ).toEqual([]);
  });

  it("failed database read returns null, not empty list", async () => {
    const db = dbOfCredentials([], { message: "canceling statement due to statement timeout" });

    expect(await provedoresAtivosDaInstalacao(db, {})).toBeNull();
  });
});
