import { describe, expect, it } from "vitest";

import { mensagemDeErro } from "@/components/contacts/TelefonesDaFicha";
import { ApiError } from "@/lib/api/types";
import { translate } from "@/lib/i18n/dicionario";
import { countryProfile } from "@/lib/legal/perfil-do-pais";
import { mensagemDoTelefone } from "@/lib/schemas/contacts";

const t = (text: string) => text;

describe("the screen shows the API phrase for invalid number", () => {
  it("message from an organization outside of Brazil reaches the screen in its entirety", () => {
    const phrase = "Telefone deve estar em formato E.164 (+351 210 000 000)";
    const error = new ApiError(422, "invalid_phone", undefined, "req-1", phrase);


    expect(mensagemDeErro(error, t)).toBe(phrase);
    expect(mensagemDeErro(error, t)).not.toContain("DDD");
  });

  it("the rest of the codes: server phrase first, local literal as resource", () => {
    const inUseWithPhrase = new ApiError(409, "phone_in_use", undefined, "req-2", "veio da API");
    expect(mensagemDeErro(inUseWithPhrase, t)).toBe("veio da API");
    const inUseWithoutPhrase = new ApiError(409, "phone_in_use", undefined, "req-3");
    expect(mensagemDeErro(inUseWithoutPhrase, t)).toBe("This number is already on another record.");
    const inesperado = mensagemDeErro(new Error("boom"), t);
    expect(inesperado).toBe("Unexpected error. Please try again.");
  });
});

describe("MessageDoTelefone speaks the language of the operator and the format of the country", () => {

  it("the {example} is that of the COUNTRY of the organization, and not a Brazilian literal", () => {
    const pt = countryProfile("PT");
    expect(mensagemDoTelefone(pt, "en")).toContain(pt.telefoneExemplo);

    const br = countryProfile("BR");


    expect(mensagemDoTelefone(br, "en")).toContain(br.telefoneExemplo.replace(/^\+55/, ""));
    expect(mensagemDoTelefone(br, "en")).toContain(br.telefoneExemplo);
  });

});
