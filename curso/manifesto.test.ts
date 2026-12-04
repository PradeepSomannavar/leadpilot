// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { abrirManifestoDaRodada, type Manifesto } from "./manifesto";
import type { Captura } from "./capturar";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
const photo: Captura = {
  foto: "capturas/cena.jpg",
  clicar: null,
  destaques: [],
  versao: "1.99.0",
  idioma: "es",
  commit_fonte: "a".repeat(40),
  capturado_em: "2026-10-27T17:00:00.000Z",
};
function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "curso-manifesto-es-"));
  directories.push(directory);
  const file = path.join(directory, "capturas.json");
  const read = (): Manifesto => JSON.parse(readFileSync(file, "utf8"));
  return { pasta: directory, arquivo: file, ler: read };
}

describe("shared photograph manifest", () => {
  it("opens without git or metadata and only publishes the completed photo's origin", async () => {
    vi.stubEnv("CURSO_COMMIT_FOTOS", "inválido");
    const f = fixture();
    const register = abrirManifestoDaRodada(f.arquivo, ["primeira", "segunda"]);
    expect(f.ler()).toEqual({
      largura: 1440,
      altura: 900,
      capturas: {},
      falhas: ["primeira", "segunda"],
    });
    await expect(
      register("primeira", async () => {
        throw new Error("medição falhou");
      }),
    ).rejects.toThrow("medição falhou");
    expect(f.ler().capturas).toEqual({});
    await register("primeira", async () => photo);
    expect(f.ler()).toMatchObject({
      idioma: "es",
      commit_fonte: photo.commit_fonte,
      versao: photo.versao,
      gerado_em: photo.capturado_em,
      falhas: ["segunda"],
      capturas: { primeira: photo },
    });
  });

  it("a persistence failure does not release a scene when the next one succeeds", async () => {
    const f = fixture();
    const register = abrirManifestoDaRodada(f.arquivo, ["primeira", "segunda"]);
    const temporary = path.join(f.pasta, `.capturas.json.${process.pid}.tmp`);
    mkdirSync(temporary);
    await expect(register("primeira", async () => photo)).rejects.toThrow();
    rmSync(temporary, { recursive: true });
    await register("segunda", async () => photo);
    expect(f.ler().falhas).toEqual(["primeira"]);
    expect(f.ler().capturas).not.toHaveProperty("primeira");
    expect(f.ler().capturas.segunda).toEqual(photo);
  });
});
