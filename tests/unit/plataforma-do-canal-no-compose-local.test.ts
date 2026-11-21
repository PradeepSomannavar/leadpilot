import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

function lerServicos(yaml: string): Map<string, string> {
  const linhas = yaml.split("\n");
  const servicos = new Map<string, string>();
  let dentroDeServices = false;
  let atual: string | null = null;
  let buffer: string[] = [];

  const fechar = () => {
    if (atual) servicos.set(atual, buffer.join("\n"));
    atual = null;
    buffer = [];
  };

  for (const linha of linhas) {
    if (/^services:\s*$/.test(linha)) {
      dentroDeServices = true;
      continue;
    }
    if (!dentroDeServices) continue;
    if (/^\S/.test(linha) && linha.trim() !== "") {
      fechar();
      dentroDeServices = false;
      continue;
    }
    const cabecalho = linha.match(/^ {2}([a-z0-9_-]+):\s*$/i);
    if (cabecalho) {
      fechar();
      atual = cabecalho[1] ?? null;
      continue;
    }
    if (atual) buffer.push(linha);
  }
  fechar();
  return servicos;
}

const LOCAL = lerServicos(fs.readFileSync(path.join(RAIZ, "docker-compose.local.yml"), "utf8"));
const PROD = lerServicos(fs.readFileSync(path.join(RAIZ, "docker-compose.prod.yml"), "utf8"));

function doCanal(servicos: Map<string, string>): [string, string][] {
  return [...servicos].filter(([, bloco]) => /^\s+WHATSAPP_HOOK_URL:/m.test(bloco));
}

describe("a plataforma da imagem do canal no compose local", () => {
  it("a sonda enxerga os serviços e acha o serviço do canal", () => {
    expect([...LOCAL.keys()], "o parser parou de enxergar os serviços").toEqual(
      expect.arrayContaining(["app", "worker", "scheduler", "redis", "srh"]),
    );
    expect(doCanal(LOCAL).length, "o achador do serviço do canal casou zero ou mais de um").toBe(1);
  });

  it("o serviço do canal declara a arquitetura que a imagem dele publica", () => {
    const [, bloco] = doCanal(LOCAL)[0] ?? [];
    expect(
      bloco,
      "sem `platform:` o Compose pede o manifesto da arquitetura do host e o pull " +
        "falha em host arm64 (`no matching manifest for linux/arm64/v8`)",
    ).toMatch(/^\s+platform: linux\/amd64$/m);
  });

  it("o compose de produção NÃO fixa plataforma: a imagem dele é escolhida por arquitetura", () => {
    const [, bloco] = doCanal(PROD)[0] ?? [];
    expect(bloco, "não achei o serviço do canal no compose de produção").toBeTruthy();
    expect(
      bloco,
      "fixar plataforma no compose de produção quebra o host arm64, que recebe a " +
        "tag publicada só para arm64 (medido)",
    ).not.toMatch(/^\s+platform:/m);
    expect(
      bloco,
      "a imagem do compose de produção saiu de interpolação: sem ela o instalador " +
        "não consegue gravar a variante nativa da arquitetura do host",
    ).toMatch(/^\s+image: \$\{/m);
  });
});
