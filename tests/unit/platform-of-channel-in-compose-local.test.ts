import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function readServices(yaml: string): Map<string, string> {
  const rows = yaml.split("\n");
  const services = new Map<string, string>();
  let insideOfServices = false;
  let current: string | null = null;
  let buffer: string[] = [];

  const close = () => {
    if (current) services.set(current, buffer.join("\n"));
    current = null;
    buffer = [];
  };

  for (const row of rows) {
    if (/^services:\s*$/.test(row)) {
      insideOfServices = true;
      continue;
    }
    if (!insideOfServices) continue;
    if (/^\S/.test(row) && row.trim() !== "") {
      close();
      insideOfServices = false;
      continue;
    }
    const header = row.match(/^ {2}([a-z0-9_-]+):\s*$/i);
    if (header) {
      close();
      current = header[1] ?? null;
      continue;
    }
    if (current) buffer.push(row);
  }
  close();
  return services;
}

const LOCAL = readServices(fs.readFileSync(path.join(ROOT, "docker-compose.local.yml"), "utf8"));
const PROD = readServices(fs.readFileSync(path.join(ROOT, "docker-compose.prod.yml"), "utf8"));

function channel(services: Map<string, string>): [string, string][] {
  return [...services].filter(([, block]) => /^\s+WHATSAPP_HOOK_URL:/m.test(block));
}

describe("the channel image platform in local compose", () => {
  it("the probe sees the services and finds the channel service", () => {
    expect([...LOCAL.keys()], "o parser parou de enxergar os serviços").toEqual(
      expect.arrayContaining(["app", "worker", "scheduler", "redis", "srh"]),
    );
    expect(channel(LOCAL).length, "o achador do serviço do canal casou zero ou mais de um").toBe(1);
  });

  it("the channel service declares the architecture that its image publishes", () => {
    const [, block] = channel(LOCAL)[0] ?? [];
    expect(
      block,
      "sem `platform:` o Compose pede o manifesto da arquitetura do host e o pull " +
        "falha em host arm64 (`no matching manifest for linux/arm64/v8`)",
    ).toMatch(/^\s+platform: linux\/amd64$/m);
  });

  it("production compose does NOT fix the platform: its image is chosen by architecture", () => {
    const [, block] = channel(PROD)[0] ?? [];
    expect(block, "não achei o serviço do canal no compose de produção").toBeTruthy();
    expect(
      block,
      "fixar plataforma no compose de produção quebra o host arm64, que recebe a " +
        "tag publicada só para arm64 (medido)",
    ).not.toMatch(/^\s+platform:/m);
    expect(
      block,
      "a imagem do compose de produção saiu de interpolação: sem ela o instalador " +
        "não consegue gravar a variante nativa da arquitetura do host",
    ).toMatch(/^\s+image: \$\{/m);
  });
});
