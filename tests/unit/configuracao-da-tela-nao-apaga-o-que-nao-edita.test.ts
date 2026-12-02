import { describe, expect, it } from "vitest";

import { configuracaoAoSalvar } from "@/lib/extensions/configuracao-da-tela";
import type { ExtensionConfiguration } from "@/lib/extensions/manifest";

describe("configuracaoAoSalvar", () => {
  it("preserves the recorded theme when the screen has not edited the palette field", () => {
    const recorded: ExtensionConfiguration = {
      density: "comfortable",
      show_description: true,
      theme: "sage",
    };

    const body = configuracaoAoSalvar(
      recorded,
      { density: "compact", show_description: false },
      null,
    );



    expect(body).toEqual({ density: "compact", show_description: false, theme: "sage" });
  });

  it("preserves recorded key that the screen does not edit", () => {
    const recorded = {
      density: "comfortable",
      show_description: true,
      algo_do_futuro: "preservado",
    } as unknown as ExtensionConfiguration;

    const body = configuracaoAoSalvar(
      recorded,
      { density: "compact", show_description: true },
      null,
    );

    expect(body).toEqual({
      density: "compact",
      show_description: true,
      algo_do_futuro: "preservado",
    });
  });

  it("saves the chosen palette and keeps the rest of the form", () => {
    const body = configuracaoAoSalvar(
      { density: "comfortable", show_description: true },
      { density: "comfortable", show_description: false, theme: { escolha: "plum" } },
      "plum",
    );

    expect(body).toEqual({ density: "comfortable", show_description: false, theme: "plum" });
  });

  it("takes away the `theme` key when the person chooses 'None'", () => {
    const body = configuracaoAoSalvar(
      { density: "comfortable", show_description: true, theme: "sage" },
      { density: "comfortable", show_description: true, theme: { escolha: null } },
      "sage",
    );


    expect("theme" in body).toBe(false);
    expect(body).toEqual({ density: "comfortable", show_description: true });
  });

  it("does not record a palette that the manifest does not declare", () => {
    const body = configuracaoAoSalvar(
      { density: "comfortable", show_description: true },
      { density: "comfortable", show_description: true, theme: { escolha: "clay" } },
      null,
    );



    expect("theme" in body).toBe(false);
  });

  it("does not change the received configuration", () => {
    const recorded: ExtensionConfiguration = {
      density: "comfortable",
      show_description: true,
      theme: "sage",
    };
    configuracaoAoSalvar(
      recorded,
      { density: "compact", show_description: false, theme: { escolha: null } },
      "sage",
    );

    expect(recorded).toEqual({ density: "comfortable", show_description: true, theme: "sage" });
  });
});
