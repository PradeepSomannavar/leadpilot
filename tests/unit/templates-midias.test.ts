import { describe, expect, it } from "vitest";

import { checkMedia, doesMediaBelongToTemplate, type TemplateMedia } from "@/lib/templates/midias";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const TPL = "22222222-2222-4222-8222-222222222222";
const OTHER_TPL = "44444444-4444-4444-8444-444444444444";
const ARQ = "0a0b0c0d-0000-4000-8000-000000000001";
const own = `${ORG}/templates/${TPL}/${ARQ}.jpg`;

describe("midiaPertenceAoTemplate", () => {
  it("accepts the path that the route generates (jpg and png)", () => {
    expect(doesMediaBelongToTemplate(own, ORG, TPL)).toBe(true);
    expect(doesMediaBelongToTemplate(own.replace(".jpg", ".png"), ORG, TPL)).toBe(true);
  });

  it.each([
    ["outra organização", `${OTHER_ORG}/templates/${TPL}/${ARQ}.jpg`],
    ["outro template", `${ORG}/templates/${OTHER_TPL}/${ARQ}.jpg`],
    ["subida de diretório", `${ORG}/templates/${TPL}/../${OTHER_TPL}/${ARQ}.jpg`],
    ["segmento extra", `${ORG}/templates/${TPL}/sub/${ARQ}.jpg`],
    ["extensão fora da lista", `${ORG}/templates/${TPL}/${ARQ}.gif`],
    ["uuid malformado", `${ORG}/templates/${TPL}/nao-e-uuid.jpg`],
    ["prefixo de conversa", `${ORG}/conv/${ARQ}.jpg`],
  ])("recusa %s", (caseValue, path) => {
    expect(doesMediaBelongToTemplate(path, ORG, TPL)).toBe(false);
  });
});

describe("conferirMidias", () => {
  const m = (n: number, mime = "image/jpeg"): TemplateMedia => ({
    storage_path: `${ORG}/templates/${TPL}/0a0b0c0d-0000-4000-8000-00000000000${n}.jpg`,
    media_mime: mime,
    media_size_bytes: n,
  });
  const current = [m(1), m(2), m(3)];

  it("calculates those removed and returns those kept from the LINE", () => {
    const forjada = { ...m(3), media_mime: "text/html", media_size_bytes: 999 };
    const r = checkMedia(current, [forjada, m(1)]);
    expect(r).toEqual({ ok: true, mantidas: [m(3), m(1)], removidas: [m(2).storage_path] });
  });

  it("rejects path that is not in the line (only removes, never adds)", () => {
    expect(checkMedia(current, [m(1), m(4)])).toEqual({ ok: false });
  });

  it("duplicate refusal", () => {
    expect(checkMedia(current, [m(1), m(1)])).toEqual({ ok: false });
  });

  it("refuse more than 5", () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => m(n));
    expect(checkMedia(six, six)).toEqual({ ok: false });
  });

  it("empty list removes everything", () => {
    expect(checkMedia(current, [])).toEqual({
      ok: true,
      mantidas: [],
      removidas: current.map((a) => a.storage_path),
    });
  });
});
