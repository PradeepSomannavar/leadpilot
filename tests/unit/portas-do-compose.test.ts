import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** Os únicos serviços que podem publicar porta TCP: são o proxy reverso. */
const PROXY = ["caddy"] as const;

const PODE_PUBLICAR_UDP = ["wacalls", "asterisk"] as const;

const ROTEAVEL = ["app"] as const;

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

function semComentarios(bloco: string): string {
  return bloco
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
}

const ARQUIVOS = [
  "docker-compose.prod.yml",
  "docker-compose.traefik.yml",
  "docker-compose.cloudflared.yml",
] as const;

const SERVICOS = new Map<string, Map<string, string>>(
  ARQUIVOS.map((f) => [f, lerServicos(fs.readFileSync(path.join(RAIZ, f), "utf8"))]),
);

describe("a fronteira de rede do que o cliente instala", () => {
  it("o parser enxerga os serviços dos dois compose", () => {
    expect([...SERVICOS.get("docker-compose.prod.yml")!.keys()].sort()).toEqual(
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
    // O override do proxy externo declara um subconjunto (só o que ele muda).
    const traefik = [...SERVICOS.get("docker-compose.traefik.yml")!.keys()];
    expect(traefik, "o override do Traefik parou de declarar serviços").toContain("app");
    expect(traefik).toContain("caddy");

    const cloudflared = [...SERVICOS.get("docker-compose.cloudflared.yml")!.keys()];
    expect(cloudflared, "o override do Cloudflare Tunnel parou de declarar serviços").toContain(
      "cloudflared",
    );
    expect(cloudflared).toContain("caddy");
  });

  it("só o proxy reverso publica porta no host", () => {
    const publicando: string[] = [];

    for (const [arquivo, servicos] of SERVICOS) {
      for (const [nome, bloco] of servicos) {
        if ((PROXY as readonly string[]).includes(nome)) continue;
        const limpo = semComentarios(bloco);
        // `ports:` na indentação do serviço (4 espaços). A forma longa
        // (`- target: 8080`) mora sob a mesma chave, então basta achar a chave.
        if (!/^\s{4}ports:/m.test(limpo)) continue;

        if ((PODE_PUBLICAR_UDP as readonly string[]).includes(nome)) {
          const trecho = /^\s{4}ports:\s*$\n((?:\s{6}-.*\n)+)/m.exec(limpo)?.[1] ?? "";
          const linhas = [...trecho.matchAll(/^\s{6}-\s*"?([^"\n]+)"?\s*$/gm)]
            .map((m) => m[1]!.trim())
            .map((l) => l.replace(/\$\{[^}]*:-([^}]*)\}/g, "$1"));
          for (const linha of linhas) {
            if (!linha.endsWith("/udp")) {
              publicando.push(`${arquivo} → ${nome}: "${linha}" não é /udp`);
              continue;
            }
            const [host, resto] = linha.split(":");
            const contentor = (resto ?? "").replace("/udp", "");
            if (host !== contentor) {
              publicando.push(`${arquivo} → ${nome}: "${linha}" remapeia (host ≠ contêiner)`);
            }
          }
          continue;
        }

        publicando.push(`${arquivo} → ${nome}`);
      }
    }

    expect(
      publicando,
      `serviço publicando porta no host: ${publicando.join(", ")}.\n` +
        `Só o proxy reverso (${PROXY.join(", ")}) pode. Todo o resto — transporte de\n` +
        `mensagens, chamada de voz, Redis, o próprio app — é alcançável apenas pela rede\n` +
        `interna do compose; publicar uma porta entrega esse serviço à internet do dia\n` +
        `para a noite, e nenhum deles foi desenhado para receber tráfego de fora.\n` +
        `Se um serviço precisar MESMO de UDP (mídia WebRTC), publique só o UDP e ponha\n` +
        `o motivo aqui, com o nome do serviço — nunca o TCP da API.`,
    ).toEqual([]);
  });

  it("nenhum serviço usa network_mode: host", () => {
    // A porta dos fundos da regra acima: sem `ports:` nenhum, `network_mode:
    // host` expõe TUDO que o processo escutar, e o teste anterior fica verde.
    const emHost: string[] = [];

    for (const [arquivo, servicos] of SERVICOS) {
      for (const [nome, bloco] of servicos) {
        if (/^\s{4}network_mode:\s*["']?host/m.test(semComentarios(bloco))) {
          emHost.push(`${arquivo} → ${nome}`);
        }
      }
    }

    expect(
      emHost,
      `serviço em network_mode: host: ${emHost.join(", ")}. Ele dispensa o mapeamento de\n` +
        `portas e expõe no host TUDO que o processo escutar — inclusive o que ninguém\n` +
        `lembrou de listar. É a mesma exposição do caso acima, por uma porta que aquele\n` +
        `teste não olha.`,
    ).toEqual([]);
  });

  it("só o app recebe label de roteamento do proxy externo", () => {
    const roteados: string[] = [];

    for (const [arquivo, servicos] of SERVICOS) {
      for (const [nome, bloco] of servicos) {
        if ((ROTEAVEL as readonly string[]).includes(nome)) continue;
        if (/traefik\.enable/.test(semComentarios(bloco))) {
          roteados.push(`${arquivo} → ${nome}`);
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

  it("o override do Cloudflare Tunnel desliga o Caddy por profile", () => {
    const bloco = SERVICOS.get("docker-compose.cloudflared.yml")!.get("caddy");
    expect(bloco, "o serviço 'caddy' sumiu do override do Cloudflare Tunnel").toBeDefined();
    expect(
      semComentarios(bloco!),
      `'caddy' perdeu o \`profiles:\` no override do Cloudflare Tunnel. Sem ele o Caddy\n` +
        `tenta publicar 80/443 e briga com o próprio túnel (que não precisa de porta).`,
    ).toMatch(/^\s{4}profiles:/m);
  });

  it("o serviço de chamada de voz nasce num profile desligado", () => {
    const bloco = SERVICOS.get("docker-compose.prod.yml")!.get("wacalls");
    expect(bloco, "o serviço 'wacalls' sumiu do compose de produção").toBeDefined();
    expect(
      semComentarios(bloco!),
      `'wacalls' perdeu o \`profiles:\`. Sem ele o serviço sobe em TODA instalação — e a\n` +
        `chamada de voz vincula um segundo aparelho ao número que já atende, com risco de\n` +
        `bloqueio da CONTA. Ninguém ganha essa capacidade por atualizar.`,
    ).toMatch(/^\s{4}profiles:\s*\[?["']?voz/m);
  });

  it("app e worker não dependem de um serviço que vive em profile", () => {
    const servicos = SERVICOS.get("docker-compose.prod.yml")!;
    const emProfile = [...servicos.entries()]
      .filter(([, b]) => /^\s{4}profiles:/m.test(semComentarios(b)))
      .map(([nome]) => nome);

    expect(emProfile, "nenhum serviço em profile — a régua deste caso está vazia").toContain(
      "wacalls",
    );

    const quebrados: string[] = [];
    for (const [nome, bloco] of servicos) {
      if (emProfile.includes(nome)) continue;
      const limpo = semComentarios(bloco);
      const dependeDe = limpo.match(/^\s{4}depends_on:[\s\S]*?(?=^\s{4}\S|\s*$)/m)?.[0] ?? "";
      for (const alvo of emProfile) {
        if (new RegExp(`^\\s+${alvo}:`, "m").test(dependeDe)) {
          quebrados.push(`${nome} → ${alvo}`);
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
