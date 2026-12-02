import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Captura } from "./capturar";

export type Manifesto = {
  largura: number;
  altura: number;
  capturas: Record<string, Captura>;
  falhas?: string[];
  idioma?: Captura["idioma"];
  commit_fonte?: string;
  versao?: string;
  gerado_em?: string;
};

export function abrirManifestoDaRodada(file: string, keys: string[]) {
  let manifest: Manifesto = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : { largura: 1440, altura: 900, capturas: {} };
  const save = (state: Manifesto) => {
    const temporary = path.join(
      path.dirname(file),
      `.${path.basename(file)}.${process.pid}.tmp`,
    );
    writeFileSync(temporary, JSON.stringify(state, null, 2));
    renameSync(temporary, file);
  };
  manifest.falhas = [...(manifest.falhas ?? [])];
  for (const key of keys) if (!manifest.falhas.includes(key)) manifest.falhas.push(key);
  save(manifest);
  return async (key: string, photograph: () => Promise<Captura>) => {
    const capture = await photograph();
    const next = { ...manifest, capturas: { ...manifest.capturas, [key]: capture } };
    if (capture.idioma !== undefined) next.idioma = capture.idioma;
    if (capture.commit_fonte !== undefined) next.commit_fonte = capture.commit_fonte;
    if (capture.versao !== undefined) next.versao = capture.versao;
    next.gerado_em = capture.capturado_em ?? new Date().toISOString();
    next.falhas = manifest.falhas!.filter((failure) => failure !== key);
    save(next);
    manifest = next;
  };
}
