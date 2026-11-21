import { describe, expect, it } from "vitest";

import { mensagemDeErro } from "@/components/contacts/TelefonesDaFicha";
import { ApiError } from "@/lib/api/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";
import { mensagemDoTelefone } from "@/lib/schemas/contacts";

const t = (texto: string) => texto;

describe("a tela mostra a frase da API para número inválido", () => {
  it("mensagem de organização fora do Brasil chega inteira à tela", () => {
    const frase = "Telefone deve estar em formato E.164 (+351 210 000 000)";
    const erro = new ApiError(422, "invalid_phone", undefined, "req-1", frase);

    // Sabotagem: devolver o texto fixo aqui é o defeito medido na tela.
    expect(mensagemDeErro(erro, t)).toBe(frase);
    expect(mensagemDeErro(erro, t)).not.toContain("DDD");
  });

  it("o resto dos códigos: frase do servidor primeiro, literal local como recurso", () => {
    const emUsoComFrase = new ApiError(409, "phone_in_use", undefined, "req-2", "veio da API");
    expect(mensagemDeErro(emUsoComFrase, t)).toBe("veio da API");
    const emUsoSemFrase = new ApiError(409, "phone_in_use", undefined, "req-3");
    expect(mensagemDeErro(emUsoSemFrase, t)).toBe("This number is already on another record.");
    const inesperado = mensagemDeErro(new Error("boom"), t);
    expect(inesperado).toBe("Unexpected error. Please try again.");
  });
});

describe("mensagemDoTelefone fala o idioma de quem opera e o formato do país", () => {

  it("o {exemplo} é o do PAÍS da organização, e não um literal brasileiro", () => {
    const pt = perfilDoPais("PT");
    expect(mensagemDoTelefone(pt, "en")).toContain(pt.telefoneExemplo);

    const br = perfilDoPais("BR");
    // No Brasil a frase ensina as duas formas: o nacional derivado do E.164 do
    // perfil e o E.164 completo.
    expect(mensagemDoTelefone(br, "en")).toContain(br.telefoneExemplo.replace(/^\+55/, ""));
    expect(mensagemDoTelefone(br, "en")).toContain(br.telefoneExemplo);
  });

});
