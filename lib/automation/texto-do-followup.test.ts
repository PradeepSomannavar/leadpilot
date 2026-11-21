import { describe, expect, it } from "vitest";

import { renderizarTextoDeFollowup } from "./texto-do-followup";

describe("renderizarTextoDeFollowup: texto de reserva", () => {
  it('sem o dado, a reserva entra no lugar (e o espaço não some)', () => {
    expect(renderizarTextoDeFollowup('Hi {{primeiro_nome|"aluno"}}, how are you?', { contact: { name: null } })).toBe(
      "Hi aluno, how are you?",
    );
  });

  it("com o dado, vale o dado", () => {
    expect(renderizarTextoDeFollowup('Oi {{primeiro_nome|"aluno"}}!', { contact: { name: "Ana Souza" } })).toBe(
      "Oi Ana!",
    );
  });

  it("regressão: sem reserva, a marcação vazia some com o espaço vizinho", () => {
    expect(renderizarTextoDeFollowup("Hi {{primeiro_nome}}!", { contact: { name: null } })).toBe("Hi!");
  });
});
