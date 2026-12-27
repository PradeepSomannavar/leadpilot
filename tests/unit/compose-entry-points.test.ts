import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const PROXY = ["caddy"] as const;

const CAN_PUBLISH_UDP = ["wacalls", "asterisk"] as const;

const ROTEAVEL = ["app"] as const;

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

function withoutComments(block: string): string {
  return block
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
}

const FILES = [
  "docker-compose.prod.yml",
  "docker-compose.traefik.yml",
  "docker-compose.cloudflared.yml",
] as const;

const SERVICES = new Map<string, Map<string, string>>(
  FILES.map((f) => [f, readServices(fs.readFileSync(path.join(ROOT, f), "utf8"))]),
);

describe("the network boundary of what the customer installs", () => {
  it("the parser sees the services of both compose", () => {
    expect([...SERVICES.get("docker-compose.prod.yml")!.keys()].sort()).toEqual(
      [
        "app",
        "asterisk",
        "caddy",
        "redis",
        "scheduler",
        "srh",
        "voice-agent",
        "wacalls",
        "waha",
        "worker",
      ].sort(),
    );

    const traefik = [...SERVICES.get("docker-compose.traefik.yml")!.keys()];
    expect(traefik, "o override do Traefik parou de declarar serviços").toContain("app");
    expect(traefik).toContain("caddy");

    const cloudflared = [...SERVICES.get("docker-compose.cloudflared.yml")!.keys()];
    expect(cloudflared, "o override do Cloudflare Tunnel parou de declarar serviços").toContain(
      "cloudflared",
    );
    expect(cloudflared).toContain("caddy");
  });

  it("only the reverse proxy publishes port on the host", () => {
    const publishing: string[] = [];

    for (const [file, services] of SERVICES) {
      for (const [name, block] of services) {
        if ((PROXY as readonly string[]).includes(name)) continue;
        const limpo = withoutComments(block);


        if (!/^\s{4}ports:/m.test(limpo)) continue;

        if ((CAN_PUBLISH_UDP as readonly string[]).includes(name)) {
          const excerpt = /^\s{4}ports:\s*$\n((?:\s{6}-.*\n)+)/m.exec(limpo)?.[1] ?? "";
          const rows = [...excerpt.matchAll(/^\s{6}-\s*"?([^"\n]+)"?\s*$/gm)]
            .map((m) => m[1]!.trim())
            .map((l) => l.replace(/\$\{[^}]*:-([^}]*)\}/g, "$1"));
          for (const row of rows) {
            if (!row.endsWith("/udp")) {
              publishing.push(`${file} → ${name}: "${row}" não é /udp`);
              continue;
            }
            const [host, rest] = row.split(":");
            const contentor = (rest ?? "").replace("/udp", "");
            if (host !== contentor) {
              publishing.push(`${file} → ${name}: "${row}" remapeia (host ≠ contêiner)`);
            }
          }
          continue;
        }

        publishing.push(`${file} → ${name}`);
      }
    }

    expect(
      publishing,
      `serviço publicando porta no host: ${publishing.join(", ")}.\n` +
        `Só o proxy reverso (${PROXY.join(", ")}) pode. Todo o resto — transporte de\n` +
        `mensagens, chamada de voz, Redis, o próprio app — é alcançável apenas pela rede\n` +
        `interna do compose; publicar uma porta entrega esse serviço à internet do dia\n` +
        `para a noite, e nenhum deles foi desenhado para receber tráfego de fora.\n` +
        `Se um serviço precisar MESMO de UDP (mídia WebRTC), publique só o UDP e ponha\n` +
        `o motivo aqui, com o nome do serviço — nunca o TCP da API.`,
    ).toEqual([]);
  });

  it("no service uses network_mode: host", () => {


    const inHost: string[] = [];

    for (const [file, services] of SERVICES) {
      for (const [name, block] of services) {
        if (/^\s{4}network_mode:\s*["']?host/m.test(withoutComments(block))) {
          inHost.push(`${file} → ${name}`);
        }
      }
    }

    expect(
      inHost,
      `serviço em network_mode: host: ${inHost.join(", ")}. Ele dispensa o mapeamento de\n` +
        `portas e expõe no host TUDO que o processo escutar — inclusive o que ninguém\n` +
        `lembrou de listar. É a mesma exposição do caso acima, por uma porta que aquele\n` +
        `teste não olha.`,
    ).toEqual([]);
  });

  it("only the app receives the routing label from the external proxy", () => {
    const roteados: string[] = [];

    for (const [file, services] of SERVICES) {
      for (const [name, block] of services) {
        if ((ROTEAVEL as readonly string[]).includes(name)) continue;
        if (/traefik\.enable/.test(withoutComments(block))) {
          roteados.push(`${file} → ${name}`);
        }
      }
    }

    expect(
      roteados,
      `serviço com label de roteamento: ${roteados.join(", ")}. O Traefik da hospedagem\n` +
        `publica por LABEL, sem porta nenhuma — é exposição à internet que o teste de\n` +
        `\`ports:\` não enxerga. Só o \`app\` tem superfície feita para o público.`,
    ).toEqual([]);
  });

  it("Cloudflare Tunnel override shuts down Caddy per profile", () => {
    const block = SERVICES.get("docker-compose.cloudflared.yml")!.get("caddy");
    expect(block, "o serviço 'caddy' sumiu do override do Cloudflare Tunnel").toBeDefined();
    expect(
      withoutComments(block!),
      `'caddy' perdeu o \`profiles:\` no override do Cloudflare Tunnel. Sem ele o Caddy\n` +
        `tenta publicar 80/443 e briga com o próprio túnel (que não precisa de porta).`,
    ).toMatch(/^\s{4}profiles:/m);
  });

  it("the voice call service is created in a disconnected profile", () => {
    const block = SERVICES.get("docker-compose.prod.yml")!.get("wacalls");
    expect(block, "o serviço 'wacalls' sumiu do compose de produção").toBeDefined();
    expect(
      withoutComments(block!),
      `'wacalls' perdeu o \`profiles:\`. Sem ele o serviço sobe em TODA instalação — e a\n` +
        `chamada de voz vincula um segundo aparelho ao número que já atende, com risco de\n` +
        `bloqueio da CONTA. Ninguém ganha essa capacidade por atualizar.`,
    ).toMatch(/^\s{4}profiles:\s*\[?["']?voz/m);
  });

  it("app and worker do not depend on a service that lives in profile", () => {
    const services = SERVICES.get("docker-compose.prod.yml")!;
    const inProfile = [...services.entries()]
      .filter(([, b]) => /^\s{4}profiles:/m.test(withoutComments(b)))
      .map(([name]) => name);

    expect(inProfile, "nenhum serviço em profile — a régua deste caso está vazia").toContain(
      "wacalls",
    );

    const quebrados: string[] = [];
    for (const [name, block] of services) {
      if (inProfile.includes(name)) continue;
      const limpo = withoutComments(block);
      const dependsOf = limpo.match(/^\s{4}depends_on:[\s\S]*?(?=^\s{4}\S|\s*$)/m)?.[0] ?? "";
      for (const target of inProfile) {
        if (new RegExp(`^\\s+${target}:`, "m").test(dependsOf)) {
          quebrados.push(`${name} → ${target}`);
        }
      }
    }

    expect(
      quebrados,
      `depends_on apontando para serviço em profile: ${quebrados.join(", ")}. Com o profile\n` +
        `inativo o dependente NÃO SOBE — e o dependente aqui é o produto inteiro.`,
    ).toEqual([]);
  });
});
