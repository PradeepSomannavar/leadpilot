import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

interface RowOfTemplate {
  provider: string;
  model_id: string;
  entrada: number;
  saida: number;
}

function templatesOfCatalog(): RowOfTemplate[] {
  const out = sql(
    `select provider || '|' || model_id || '|' ||
            coalesce(input_price_per_million_cents::text, 'null') || '|' ||
            coalesce(output_price_per_million_cents::text, 'null')
       from public.ai_models
      where deprecated_at is null
      order by provider, model_id;`,
  );
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [provider, model_id, entry, output] = l.split("|");
      return {
        provider: provider!,
        model_id: model_id!,
        entrada: Number(entry),
        saida: Number(output),
      };
    });
}

describe("model catalog", () => {
  it("does not come empty (vacuity guard)", () => {
    expect(templatesOfCatalog().length).toBeGreaterThan(0);
  });

  it("each provider has EXACTLY one standard", () => {


    const out = sql(
      `select provider || '=' || count(*) from public.ai_models
        where is_default_for_provider group by provider order by provider;`,
    );
    const defaults = out.split("\n").map((l) => l.trim()).filter(Boolean);
    expect(defaults.sort()).toEqual(["anthropic=1", "google=1", "openai=1"]);
  });

  it("each provider's default is not deprecated", () => {
    const out = sql(
      `select provider from public.ai_models
        where is_default_for_provider and deprecated_at is not null;`,
    );
    expect(out.trim()).toBe("");
  });

  it("every model in the catalog has a price on both sides", () => {
    const withoutPrice = templatesOfCatalog().filter(
      (m) => !Number.isFinite(m.entrada) || !Number.isFinite(m.saida),
    );
    expect(withoutPrice.map((m) => m.model_id)).toEqual([]);
  });

  it("the price of the screen is the SAME as the account uses", () => {


    const out = sql(
      `select m.model_id || ': catalogo=' ||
              m.input_price_per_million_cents || '/' || m.output_price_per_million_cents ||
              ' conta=' || p.prompt_cents_per_million_tokens::int || '/' ||
              p.completion_cents_per_million_tokens::int
         from public.ai_models m
         join public.ai_pricing p on p.model = m.model_id
        where m.deprecated_at is null
          and (m.input_price_per_million_cents <> p.prompt_cents_per_million_tokens
            or m.output_price_per_million_cents <> p.completion_cents_per_million_tokens)
        order by m.model_id;`,
    );
    expect(out.trim(), `divergência de preço entre ai_models e ai_pricing:\n${out}`).toBe("");
  });

  it("the price of catalog models comes from the catalog, not from automatic curing", () => {
    const out = sql(
      `select m.model_id || ' (preço veio de: ' || coalesce(p.notes, '(sem linha)') || ')'
         from public.ai_models m
         left join public.ai_pricing p on p.model = m.model_id
        where m.deprecated_at is null
          and m.model_id in ('claude-opus-5','claude-sonnet-5','claude-opus-4-8',
                             'claude-haiku-5-5','claude-sonnet-5-5','claude-opus-5-5',
                             'gpt-6-luna','gpt-6.1-sol','gpt-6.1-terra','gpt-6-astra',
                             'gpt-5.6-sol','gpt-5.6-terra','gpt-5.6-luna','gpt-5.5',
                             'gpt-5.5-pro','gpt-5.4','gpt-5.4-mini','gpt-5.4-nano',
                             'gpt-5.4-pro','gemini-3.1-pro-preview','gemini-3.5-flash',
                             'gemini-3.5-flash-lite',
                             'gemini-2.5-flash-lite','gemini-2.0-flash')
          and (p.model is null or p.notes not like 'catálogo%')
        order by 1;`,
    );
    expect(
      out.trim(),
      `modelo do catálogo sem preço PRÓPRIO — numa instalação fresca (passada única) ` +
        `ele fica sem preço até o primeiro update:\n${out}`,
    ).toBe("");
  });

  it("the current generation of the three providers is in the catalog", () => {
    const ids = new Set(templatesOfCatalog().map((m) => m.model_id));
    for (const expected of [
      "claude-opus-5",
      "claude-sonnet-5",
      "claude-haiku-5-5",
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
      "gpt-6-luna",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-astra",
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
    ]) {
      expect(ids.has(expected), `${expected} ausente do catálogo`).toBe(true);
    }
  });

  it("Gemini 3.5 Flash-Lite can be selected and validated for tools and vision", () => {
    const out = sql(
      `select provider || '|' || model_id || '|' || supports_tools || '|' ||
              supports_vision || '|' || is_default_for_provider
         from public.ai_models
        where provider = 'google' and model_id = 'gemini-3.5-flash-lite'
          and deprecated_at is null;`,
    );
    expect(out.trim()).toBe("google|gemini-3.5-flash-lite|true|true|false");
  });
});
