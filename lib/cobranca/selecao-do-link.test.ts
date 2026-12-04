import { describe, expect, it } from "vitest";
import { selecionarPlanoDoLink } from "./selecao-do-link";

const ids = [
  "10000000-0000-4000-8000-000000000001",
  "10000000-0000-4000-8000-000000000002",
  "10000000-0000-4000-8000-000000000003",
  "10000000-0000-4000-8000-000000000004",
] as const;
const offered = ids.map((id) => ({ id }));
const resolve = (request: string | string[] | undefined, invitation = false) =>
  selecionarPlanoDoLink(request, offered, ids[0], invitation);

describe("Plan selection through a public link", () => {
  it.each(ids)("Selects exactly the offered plan %s", (id) => {
    expect(resolve(id)).toEqual({ planoInicial: id, linkInvalido: false, linkEscolheuPlano: true });
  });
  it("Without a request, preserves the default and existing Google path", () => {
    expect(resolve(undefined)).toEqual({ planoInicial: ids[0], linkInvalido: false, linkEscolheuPlano: false });
  });
  const rejectedItems: (string | string[])[] = ["10000000-0000-4000-8000-000000000099", "", "https://externo.test", [ids[1], ids[2]]];
  it.each(rejectedItems)("Rejects private, invalid or ambiguous plans with a notice while preserving Google: %s", (requestLocal) => {
    expect(resolve(requestLocal)).toEqual({ planoInicial: ids[0], linkInvalido: true, linkEscolheuPlano: false });
  });
  it("Without offered plans, ignores the link without notice or hiding Google", () => {
    for (const requestLocal2 of [ids[1], "abc"]) {
      expect(selecionarPlanoDoLink(requestLocal2, [], undefined, false)).toEqual({ planoInicial: undefined, linkInvalido: false, linkEscolheuPlano: false });
    }
  });
  it("Invitation takes precedence over valid or invalid plan selection", () => {
    for (const requestLocal3 of [ids[1], "inválido"]) {
      expect(resolve(requestLocal3, true)).toEqual({ planoInicial: ids[0], linkInvalido: false, linkEscolheuPlano: false });
    }
  });
});
