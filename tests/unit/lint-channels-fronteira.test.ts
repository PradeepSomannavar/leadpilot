import { describe, expect, it } from "vitest";

import { PATTERNS, namesProvider } from "../../scripts/lint-channels.pattern";

describe("provider name pattern border", () => {
  it.each([

    ["WAHA_API_KEY", "env var: `_` depois do nome não fechava a fronteira"],
    ["WAHA_API_BASE_URL", "env var"],
    ["waha_session_name", "coluna de banco — a grafia mais frequente no repo"],
    ["waha_sessions_count", "campo de resposta de API"],
    ["waha_error", "código de erro"],
    ["X_WAHA", "`_` antes do nome também não abria a fronteira"],
    ["WahaChannelAdapter", "identificador PascalCase"],
    ["WahaClient", "identificador PascalCase"],
    ["createWahaSession", "segmento PascalCase no meio do identificador"],

    ["waha", "menção nua"],
    ["WAHA", "menção nua em caixa alta"],
    ["import { x } from '@/lib/waha/client'", "caminho de import"],
    ["meta_cloud", "outro provider do vocabulário"],
    ["graph.facebook.com", "host de provider"],
  ])("reconhece %s (%s)", (text) => {
    expect(namesProvider(text)).toBe(true);
  });

  it.each([
    ["wahax", "`waha` como prefixo de outra palavra"],
    ["xwaha", "`waha` como sufixo de outra palavra"],
    ["wahalla", "palavra que apenas começa igual"],
    ["Wahalla", "idem, em PascalCase — `Waha` seguido de minúscula não é segmento"],
    ["metacloud", "sem o separador, não é o termo do vocabulário"],
    ["graphxfacebookxcom", "o ponto do host é literal, não coringa"],
  ])("DOES NOT recognize %s (%s)", (text) => {
    expect(namesProvider(text)).toBe(false);
  });

  it("the two borders are independent (vacuity guard)", () => {
    expect(PATTERNS.SEPARADO.test("WahaClient")).toBe(false);
    expect(PATTERNS.PASCAL.test("waha_session_name")).toBe(false);

    expect(PATTERNS.SEPARADO.source).not.toContain("\\b");
    expect(PATTERNS.PASCAL.source).not.toContain("\\b");
  });
});
