import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProfileForm } from "@/app/app/settings/profile/_form";
import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { IDIOMAS, IDIOMA_PADRAO, normalizarIdioma, parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { REGISTRO_DE_IDIOMAS, type IdiomaRegistrado, type NivelDeIdioma } from "@/lib/i18n/registro";

vi.mock("@/app/actions/settings/updateProfile", () => ({
  updateProfile: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/app/actions/settings/updateTenant", () => ({
  updateTenant: vi.fn(async () => ({ ok: true })),
}));

const NIVEIS_QUE_APARECEM: ReadonlySet<NivelDeIdioma> = new Set(["telas_principais", "completo"]);
const aparece = (idioma: IdiomaRegistrado) => NIVEIS_QUE_APARECEM.has(idioma.nivel);
const VISIVEIS = REGISTRO_DE_IDIOMAS.filter(aparece);

describe("o registro de idiomas", () => {
  it("não repete código, tag nem subtag do navegador", () => {
    const codigos = REGISTRO_DE_IDIOMAS.map((idioma) => idioma.codigo);
    const tags = REGISTRO_DE_IDIOMAS.map((idioma) => idioma.tagBcp47);
    const subtags = REGISTRO_DE_IDIOMAS.flatMap((idioma) => [...idioma.subtagsDoNavegador]);
    expect(new Set(codigos).size).toBe(codigos.length);
    expect(new Set(tags).size).toBe(tags.length);
    // Duas línguas reivindicando `zh` fariam o `Accept-Language` escolher pela
    // ordem do arquivo, em silêncio.
    expect(new Set(subtags).size).toBe(subtags.length);
  });

  it("começa pelo padrão do produto", () => {
    expect(REGISTRO_DE_IDIOMAS[0]?.codigo).toBe(IDIOMA_PADRAO);
  });

  it("só o inglês está disponível", () => {
    const nivel = (codigo: string) => REGISTRO_DE_IDIOMAS.find((i) => i.codigo === codigo)?.nivel;
    expect(nivel("en")).toBe("completo");
    expect(nivel("pt-BR")).toBeUndefined();
    expect(nivel("es")).toBeUndefined();
  });

  it("nenhum idioma declara `telas_principais` enquanto a régua não existe", () => {
    const semRegua = REGISTRO_DE_IDIOMAS.filter(
      (idioma: IdiomaRegistrado) => idioma.nivel === "telas_principais",
    );
    expect(
      semRegua.map((idioma) => idioma.codigo),
      "`telas_principais` ainda não tem régua medida: use `em_construcao` até a fatia 5 do PROG-022",
    ).toEqual([]);
  });
});

describe("em construção não chega a ninguém", () => {
  it("a lista servida é exatamente a dos níveis que aparecem, na ordem do registro", () => {
    expect([...IDIOMAS]).toEqual(VISIVEIS.map((idioma) => idioma.codigo));
  });

  it("um valor salvo em idioma que não aparece é servido como o padrão", () => {
    // `user_metadata.locale` e `organizations.locale` não têm CHECK: um valor
    // pode chegar pelo banco. Servi-lo mostraria uma tradução pela metade.
    for (const idioma of REGISTRO_DE_IDIOMAS) {
      const esperado = aparece(idioma) ? idioma.codigo : IDIOMA_PADRAO;
      expect(normalizarIdioma(idioma.codigo), idioma.codigo).toBe(esperado);
    }
  });

  it("o navegador não escolhe um idioma que não aparece", () => {
    // Quem nunca escolheu não pode cair numa tradução em construção: o login
    // sairia misturado, com o que falta em português.
    for (const idioma of REGISTRO_DE_IDIOMAS) {
      for (const subtag of idioma.subtagsDoNavegador) {
        const esperado = aparece(idioma) ? idioma.codigo : null;
        expect(parseAcceptLanguage(`${subtag}-XX,${subtag};q=0.9`), subtag).toBe(esperado);
      }
    }
  });
});

describe("as telas de Configurações oferecem o que o registro deixa aparecer", () => {
  it("perfil: não mostra seletor de idioma quando só há inglês", () => {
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

  it("organização: não mostra seletor de idioma quando só há inglês", () => {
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
