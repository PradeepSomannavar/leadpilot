import { describe, expect, it } from "vitest";

import { PADROES, nomeiaProvider } from "../../scripts/lint-channels.pattern";

describe("fronteira do padrão de nome de provider", () => {
  it.each([
    // Os que o `\b` deixava passar — o defeito da #118, em suas duas pontas.
    ["WAHA_API_KEY", "env var: `_` depois do nome não fechava a fronteira"],
    ["WAHA_API_BASE_URL", "env var"],
    ["waha_session_name", "coluna de banco — a grafia mais frequente no repo"],
    ["waha_sessions_count", "campo de resposta de API"],
    ["waha_error", "código de erro"],
    ["X_WAHA", "`_` antes do nome também não abria a fronteira"],
    ["WahaChannelAdapter", "identificador PascalCase"],
    ["WahaClient", "identificador PascalCase"],
    ["createWahaSession", "segmento PascalCase no meio do identificador"],
    // Os que já funcionavam — ficam para o conserto não regredir o que servia.
    ["waha", "menção nua"],
    ["WAHA", "menção nua em caixa alta"],
    ["import { x } from '@/lib/waha/client'", "caminho de import"],
    ["meta_cloud", "outro provider do vocabulário"],
    ["graph.facebook.com", "host de provider"],
  ])("reconhece %s (%s)", (texto) => {
    expect(nomeiaProvider(texto)).toBe(true);
  });

  it.each([
    ["wahax", "`waha` como prefixo de outra palavra"],
    ["xwaha", "`waha` como sufixo de outra palavra"],
    ["wahalla", "palavra que apenas começa igual"],
    ["Wahalla", "idem, em PascalCase — `Waha` seguido de minúscula não é segmento"],
    ["metacloud", "sem o separador, não é o termo do vocabulário"],
    ["graphxfacebookxcom", "o ponto do host é literal, não coringa"],
  ])("NÃO reconhece %s (%s)", (texto) => {
    expect(nomeiaProvider(texto)).toBe(false);
  });

  it("as duas fronteiras são independentes (guarda de vacuidade)", () => {
    expect(PADROES.SEPARADO.test("WahaClient")).toBe(false);
    expect(PADROES.PASCAL.test("waha_session_name")).toBe(false);
    // E nenhuma delas pode voltar a usar `\b`, que é o defeito da #118.
    expect(PADROES.SEPARADO.source).not.toContain("\\b");
    expect(PADROES.PASCAL.source).not.toContain("\\b");
  });
});
