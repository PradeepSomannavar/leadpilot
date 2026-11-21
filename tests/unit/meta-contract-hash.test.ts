import { describe, expect, it } from "vitest";
import { hashContract } from "@/lib/channels/meta/contract-hash";

describe("hashContract", () => {
  it("é estável a reordenação de chaves — senão toda config vira obsoleta a cada sync", () => {
    const a = [{ type: "BODY", text: "Oi {{1}}" }];
    const b = [{ text: "Oi {{1}}", type: "BODY" }];
    expect(hashContract(a)).toBe(hashContract(b));
  });

  it("muda quando um placeholder é ACRESCENTADO", () => {
    const antes = [{ type: "BODY", text: "Oi {{1}}" }];
    const depois = [{ type: "BODY", text: "Oi {{1}}, pedido {{2}}" }];
    expect(hashContract(antes)).not.toBe(hashContract(depois));
  });

  it("muda quando o FORMATO do header muda (o caso do 132012)", () => {
    const texto = [{ type: "HEADER", format: "TEXT", text: "Oi" }];
    const imagem = [{ type: "HEADER", format: "IMAGE" }];
    expect(hashContract(texto)).not.toBe(hashContract(imagem));
  });

  it("é estável a mudança de texto que NÃO afeta parâmetro", () => {
    // Corrigir uma vírgula no corpo não deve invalidar a config de ninguém.
    const a = [{ type: "BODY", text: "Olá {{1}}, tudo bem?" }];
    const b = [{ type: "BODY", text: "Olá {{1}} tudo bem?" }];
    expect(hashContract(a)).toBe(hashContract(b));
  });

  it("muda quando a Meta troca POSITIONAL por NAMED, com os MESMOS components", () => {
    const components = [{ type: "BODY", text: "Oi {{1}}" }];
    expect(hashContract(components, "POSITIONAL")).not.toBe(hashContract(components, "NAMED"));
  });

  it("omitir o formato é o mesmo que declarar POSITIONAL — é o default da Meta", () => {
    const components = [{ type: "BODY", text: "Oi {{1}}" }];
    expect(hashContract(components)).toBe(hashContract(components, "POSITIONAL"));
  });
});
