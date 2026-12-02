// @vitest-environment node
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  alvoNoIdioma,
  commitDaFoto,
  idiomaDaCaptura,
  pastaDaSaida,
  seletorNoIdioma,
  textoDaInterface,
  textoDoAlvo,
} from "./idioma";

afterEach(() => vi.unstubAllEnvs());
describe("language of real photographs", () => {
  it("keeps Portuguese as the default and separates the Spanish directory", () => {
    vi.stubEnv("CURSO_IDIOMA", "pt-BR");
    vi.stubEnv("CURSO_SAIDA", "");
    expect(idiomaDaCaptura()).toBe("pt-BR");
    expect(pastaDaSaida()).toMatch(/curso\/saida$/);
    expect(textoDaInterface("Take over")).toBe("Take over");
    vi.stubEnv("CURSO_IDIOMA", "es");
    expect(pastaDaSaida()).toMatch(/curso\/saida\/es$/);
    expect(textoDaInterface("Take over")).toBe("Asumir");
  });
  it("rejects languages not served by the app and commits without provenance", () => {
    vi.stubEnv("CURSO_IDIOMA", "en");
    expect(idiomaDaCaptura).toThrow(/a interface inglesa/);
    vi.stubEnv("CURSO_COMMIT_FOTOS", "main");
    expect(commitDaFoto).toThrow(/commit completo/);
    vi.stubEnv("CURSO_COMMIT_FOTOS", "1".repeat(40));
    expect(commitDaFoto()).toBe("1".repeat(40));
  });
  it("allows explicit output without changing the workbench accounts directory", () => {
    vi.stubEnv("CURSO_SAIDA", "curso/saida/rodada-es");
    expect(pastaDaSaida()).toBe(path.resolve("curso/saida/rodada-es"));
  });
  it("translates visible selectors and preserves IDs, coordinates, and proper names", () => {
    vi.stubEnv("CURSO_IDIOMA", "es");
    const target = {
      role: "button",
      nome: "Take over",
      exato: true,
      dentro: { testid: "conversation-header" },
    };
    expect(alvoNoIdioma(target)).toEqual({ ...target, nome: "Asumir" });
    expect(target.nome).toBe("Take over");
    expect(textoDoAlvo("Helena Prado")).toBe("Helena Prado");
    expect(textoDoAlvo("^Fila", true)).toBe("^Cola");
    expect(seletorNoIdioma('button[aria-label="Assumir"]:has-text("Fechar")')).toBe(
      'button[aria-label="Asumir"]:has-text("Cerrar")',
    );
    expect(seletorNoIdioma('[aria-label^="Responsável:"]')).toBe('[aria-label^="Responsable:"]');
    expect(seletorNoIdioma('[aria-label="Posição 1 na fila"]')).toBe(
      '[aria-label="Posición 1 en la cola"]',
    );
    expect(seletorNoIdioma('div:text-matches("^Meta do mês", "i")')).toBe(
      'div:text-matches("^Meta del mes", "i")',
    );
    expect(seletorNoIdioma("div:text-matches('^Trilha de auditoria')")).toBe(
      "div:text-matches('^Pista de auditoría')",
    );
    expect(seletorNoIdioma('[data-testid="assumir-conversa"]')).toBe(
      '[data-testid="assumir-conversa"]',
    );
  });
  it("finds translated conversation excerpts without confusing interface labels", () => {
    vi.stubEnv("CURSO_IDIOMA", "es");
    expect(seletorNoIdioma('div:has-text("Pode sim! Preciso levar algum exame?")')).toContain(
      "¿Necesito llevar algún examen?",
    );
    expect(seletorNoIdioma('button:has-text("Cancelar")')).toBe('button:has-text("Cancelar")');
    expect(textoDaInterface("/exame")).toBe("/sangre");
    expect(textoDaInterface("laudo")).toBe("informe");
  });

  it("preserves seed names without preventing translation of buttons within them", () => {
    vi.stubEnv("CURSO_IDIOMA", "es");
    const target = {
      role: "button",
      nome: "Edit",
      dentro: { css: 'li:has-text("Profissional")', literal: true },
    };
    expect(alvoNoIdioma(target)).toEqual({ ...target, nome: "Edit" });
    expect(seletorNoIdioma(target.dentro.css)).toBe('li:has-text("Professional")');
    expect(alvoNoIdioma({ ...target, nome: "Save" })).toEqual({ ...target, nome: "Guardar" });
  });
});
