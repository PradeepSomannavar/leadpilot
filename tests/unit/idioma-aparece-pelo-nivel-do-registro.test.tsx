import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProfileForm } from "@/app/app/settings/profile/_form";
import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { IDIOMAS, IDIOMA_PADRAO, normalizeLanguage, parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { LANGUAGE_REGISTRY, type RegisteredLanguage, type LanguageLevel } from "@/lib/i18n/registro";

vi.mock("@/app/actions/settings/updateProfile", () => ({
  updateProfile: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/app/actions/settings/updateTenant", () => ({
  updateTenant: vi.fn(async () => ({ ok: true })),
}));

const LEVELS_THAT_APPEAR: ReadonlySet<LanguageLevel> = new Set(["telas_principais", "completo"]);
const appears = (idioma: RegisteredLanguage) => LEVELS_THAT_APPEAR.has(idioma.nivel);
const VISIBLE = LANGUAGE_REGISTRY.filter(appears);

describe("the language registry", () => {
  it("does not repeat browser code, tags or subtags", () => {
    const codes = LANGUAGE_REGISTRY.map((idioma) => idioma.codigo);
    const tags = LANGUAGE_REGISTRY.map((idioma) => idioma.tagBcp47);
    const subtags = LANGUAGE_REGISTRY.flatMap((idioma) => [...idioma.subtagsDoNavegador]);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(tags).size).toBe(tags.length);


    expect(new Set(subtags).size).toBe(subtags.length);
  });

  it("starts with the product standard", () => {
    expect(LANGUAGE_REGISTRY[0]?.codigo).toBe(IDIOMA_PADRAO);
  });

  it("only English is available", () => {
    const level = (code: string) => LANGUAGE_REGISTRY.find((i) => i.codigo === code)?.nivel;
    expect(level("en")).toBe("completo");
    expect(level("pt-BR")).toBeUndefined();
    expect(level("es")).toBeUndefined();
  });

  it("no language declares `telas_principais` while the ruler does not exist", () => {
    const withoutRule = LANGUAGE_REGISTRY.filter(
      (idioma: RegisteredLanguage) => idioma.nivel === "telas_principais",
    );
    expect(
      withoutRule.map((idioma) => idioma.codigo),
      "`telas_principais` ainda não tem régua medida: use `em_construcao` até a fatia 5 do PROG-022",
    ).toEqual([]);
  });
});

describe("under construction does not reach anyone", () => {
  it("the list served is exactly that of the levels that appear, in the order of registration", () => {
    expect([...IDIOMAS]).toEqual(VISIBLE.map((idioma) => idioma.codigo));
  });

  it("a value saved in a language that does not appear is served as the default", () => {


    for (const idioma of LANGUAGE_REGISTRY) {
      const expected = appears(idioma) ? idioma.codigo : IDIOMA_PADRAO;
      expect(normalizeLanguage(idioma.codigo), idioma.codigo).toBe(expected);
    }
  });

  it("the browser does not choose a language that does not appear", () => {


    for (const idioma of LANGUAGE_REGISTRY) {
      for (const subtag of idioma.subtagsDoNavegador) {
        const expected = appears(idioma) ? idioma.codigo : null;
        expect(parseAcceptLanguage(`${subtag}-XX,${subtag};q=0.9`), subtag).toBe(expected);
      }
    }
  });
});

describe("the Settings screens offer what the registry allows to appear", () => {
  it("profile: does not show language selector when there is only English", () => {
    render(
      <IdiomaProvider locale="pt-BR">
        <ProfileForm
          email="dona@empresa.com"
          initialFullName="Dona da Empresa"
          initialAvatarUrl={null}
          initialLocale="en"
          initialTimezone="America/Sao_Paulo"
        />
      </IdiomaProvider>,
    );
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
  });

  it("organization: does not show language selector when there is only English", () => {
    render(
      <IdiomaProvider locale="pt-BR">
        <TenantForm
          initial={{
            display_name: "Business",
            legal_name: "Empresa Ltda",
            cnpj: null,
            timezone: "America/Sao_Paulo",
            locale: "en",
            currency: "BRL",
            media_retention_days: 365,
            media_retention_enforced: true,
            dpo_email: null,
            privacy_policy_url: null,
          }}
        />
      </IdiomaProvider>,
    );
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
  });
});
