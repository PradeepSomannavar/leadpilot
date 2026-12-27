// @vitest-environment node
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  localizedTarget,
  screenshotCommit,
  captureLanguage,
  outputDirectory,
  localizedSelector,
  interfaceText,
  targetText,
} from "./language";

afterEach(() => vi.unstubAllEnvs());
describe("language of real photographs", () => {
  it("keeps Portuguese as the default and separates the Spanish directory", () => {
    vi.stubEnv("CURSO_IDIOMA", "pt-BR");
    vi.stubEnv("CURSO_SAIDA", "");
    expect(captureLanguage()).toBe("pt-BR");
    expect(outputDirectory()).toMatch(/course[\\/]saida$/);
    expect(interfaceText("Take over")).toBe("Take over");
    vi.stubEnv("CURSO_IDIOMA", "es");
    expect(outputDirectory()).toMatch(/course[\\/]saida[\\/]es$/);
    // English-only app: the `es` directory only separates captures; labels stay English.
    expect(interfaceText("Take over")).toBe("Take over");
  });
  it("rejects languages not served by the app and commits without provenance", () => {
    vi.stubEnv("CURSO_IDIOMA", "en");
    expect(captureLanguage).toThrow(/a interface inglesa/);
    vi.stubEnv("CURSO_COMMIT_FOTOS", "main");
    expect(screenshotCommit).toThrow(/commit completo/);
    vi.stubEnv("CURSO_COMMIT_FOTOS", "1".repeat(40));
    expect(screenshotCommit()).toBe("1".repeat(40));
  });
  it("allows explicit output without changing the workbench accounts directory", () => {
    vi.stubEnv("CURSO_SAIDA", "curso/saida/rodada-es");
    expect(outputDirectory()).toBe(path.resolve("curso/saida/rodada-es"));
  });
  it("translates visible selectors and preserves IDs, coordinates, and proper names", () => {
    vi.stubEnv("CURSO_IDIOMA", "es");
    const target = {
      role: "button",
      nome: "Take over",
      exato: true,
      dentro: { testid: "conversation-header" },
    };
    expect(localizedTarget(target)).toEqual({ ...target, nome: "Take over" });
    expect(target.nome).toBe("Take over");
    expect(targetText("Helena Prado")).toBe("Helena Prado");
    expect(targetText("^Fila", true)).toBe("^Cola");
    expect(localizedSelector('button[aria-label="Assumir"]:has-text("Fechar")')).toBe(
      'button[aria-label="Take over"]:has-text("Close")',
    );
    expect(localizedSelector('[aria-label^="Responsável:"]')).toBe('[aria-label^="Responsable:"]');
    expect(localizedSelector('[aria-label="Posição 1 na fila"]')).toBe(
      '[aria-label="Posición 1 en la cola"]',
    );
    expect(localizedSelector('div:text-matches("^Meta do mês", "i")')).toBe(
      'div:text-matches("^Monthly goal", "i")',
    );
    expect(localizedSelector("div:text-matches('^Trilha de auditoria')")).toBe(
      "div:text-matches('^Audit trail')",
    );
    expect(localizedSelector('[data-testid="assumir-conversa"]')).toBe(
      '[data-testid="assumir-conversa"]',
    );
  });
  it("finds translated conversation excerpts without confusing interface labels", () => {
    vi.stubEnv("CURSO_IDIOMA", "es");
    expect(localizedSelector('div:has-text("Pode sim! Preciso levar algum exame?")')).toContain(
      "¿Necesito llevar algún examen?",
    );
    expect(localizedSelector('button:has-text("Cancelar")')).toBe('button:has-text("Cancel")');
    expect(interfaceText("/exame")).toBe("/sangre");
    expect(interfaceText("laudo")).toBe("informe");
  });

  it("preserves seed names without preventing translation of buttons within them", () => {
    vi.stubEnv("CURSO_IDIOMA", "es");
    const target = {
      role: "button",
      nome: "Edit",
      dentro: { css: 'li:has-text("Profissional")', literal: true },
    };
    expect(localizedTarget(target)).toEqual({ ...target, nome: "Edit" });
    expect(localizedSelector(target.dentro.css)).toBe('li:has-text("Professional")');
    expect(localizedTarget({ ...target, nome: "Save" })).toEqual({ ...target, nome: "Save" });
  });
});
