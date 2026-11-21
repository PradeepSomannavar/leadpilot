import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const COMPOSE_PROD = path.join(RAIZ, "docker-compose.prod.yml");

const compose = fs.readFileSync(COMPOSE_PROD, "utf8");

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
    // Qualquer chave de topo (coluna 0) encerra a seção de serviços.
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

const servicos = lerServicos(compose);

/** Só as imagens que NÓS publicamos. Upstream tem regra própria, mais abaixo. */
const NOSSOS = ["app", "worker", "scheduler", "voice-agent"] as const;

describe("packaging — o artefato que o cliente instala", () => {
  it("o parser enxerga os 10 serviços de produção", () => {
    expect([...servicos.keys()].sort()).toEqual(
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
  });

  it.each(NOSSOS)("o serviço '%s' declara image: — nunca só build:", (nome) => {
    const bloco = servicos.get(nome);
    expect(bloco, `serviço '${nome}' sumiu do compose de produção`).toBeDefined();

    const temImage = /^\s{4}image:\s*\S/m.test(bloco!);
    expect(
      temImage,
      `'${nome}' não declara image:. Serviço build-only é pulado por 'docker compose pull' ` +
        `e imune a 'up -d' sem --build: ele é construído na VPS do cliente e NUNCA é ` +
        `atualizado. Publique a imagem e declare image: (o build: pode ficar ao lado, ` +
        `como escape). Ver docs/doctrine/packaging.md, invariante 1.`,
    ).toBe(true);
  });

  const COM_BUILD = ["worker", "scheduler", "voice-agent"] as const;

  it.each(COM_BUILD)(
    "o serviço '%s' declara build: ao lado do image: — escape barato (#1060)",
    (nome) => {
      const bloco = servicos.get(nome);
      expect(bloco, `serviço '${nome}' sumiu do compose de produção`).toBeDefined();

      const temBuild = /^ {4}build:/m.test(bloco!);
      expect(
        temBuild,
        `'${nome}' perdeu o build: ao lado do image:. Sem ele, um 'up -d' à mão numa VPS ` +
          `cuja arquitetura não é a das imagens publicadas (Oracle Ampere/ARM) morre com ` +
          `"No such image" — e o build desses três é barato, não o next-build do app. ` +
          `Ver docs/doctrine/packaging.md, invariante 1.`,
      ).toBe(true);
    },
  );

  it("o serviço 'app' NÃO declara build: no compose de produção — de propósito (#1060)", () => {
    const bloco = servicos.get("app");
    expect(bloco, "serviço 'app' sumiu do compose de produção").toBeDefined();

    const temBuild = /^ {4}build:/m.test(bloco!);
    expect(
      temBuild,
      `'app' ganhou build: ao lado do image: no compose de produção. Medido no Compose: ` +
        `com os dois presentes o 'up -d' CONSTRÓI em QUALQUER falha de pull (tag inexistente, ` +
        `registro fora por DNS, "no matching manifest"), e o portão ` +
        `'build_local_permitido' do update.sh — que recusa construir com o registro fora, ` +
        `depois do OOM no next-build da #1955 — só é consultado quando o 'up -d' FALHA. ` +
        `Sem build: aqui é isso que entrega a decisão a ele. Quem quer construir o app usa ` +
        `o docker-compose.build.yml, que passa APP_VERSION como argumento (por este build: o ` +
        `app sairia com APP_VERSION=dev do Dockerfile).`,
    ).toBe(false);
  });

  it("nenhum serviço de produção é build-only", () => {
    const buildOnly = [...servicos.entries()]
      .filter(([, bloco]) => /^\s{4}build:/m.test(bloco) && !/^\s{4}image:\s*\S/m.test(bloco))
      .map(([nome]) => nome);

    expect(
      buildOnly,
      `serviço(s) build-only em produção: ${buildOnly.join(", ")}. ` +
        `É o defeito do 'worker' voltando: build na VPS do cliente que nenhum update alcança.`,
    ).toEqual([]);
  });

  it("toda imagem upstream está pinada — nunca :latest nem tag implícita", () => {
    const soltas: string[] = [];

    for (const [nome, bloco] of servicos) {
      if ((NOSSOS as readonly string[]).includes(nome)) continue;
      const m = bloco.match(/^\s{4}image:\s*(\S+)/m);
      if (!m) continue;

      // Tira a interpolação ${VAR:-default} e fica com o default, que é o que
      // vale para quem não configurou nada — ou seja, para todo mundo.
      const ref = (m[1] ?? "").replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1");

      if (ref.includes("@sha256:")) continue; // pin por digest: o mais forte que existe

      const depoisDoHost = ref.split("/").pop() ?? "";
      const temTag = depoisDoHost.includes(":");
      const tag = temTag ? depoisDoHost.split(":").pop() : null;

      if (!temTag || tag === "latest") {
        soltas.push(`${nome} -> ${ref}`);
      }
    }

    expect(
      soltas,
      `imagem upstream sem pin: ${soltas.join(", ")}. Sem tag = ':latest', e o 'dc pull' do ` +
        `update.sh entrega ao cliente qualquer versão que o upstream tenha publicado, ` +
        `inclusive uma nunca testada por nós — no meio de uma atualização. ` +
        `Ver docs/doctrine/packaging.md, invariante 4.`,
    ).toEqual([]);
  });

  it("o pull_policy acompanha a mutabilidade da tag, nos dois sentidos", () => {
    let avaliados = 0;

    for (const nome of NOSSOS) {
      const bloco = servicos.get(nome)!;
      const politica = bloco.match(/^\s{4}pull_policy:\s*(\S+)/m)?.[1];
      expect(politica, `'${nome}' não declara pull_policy`).toBeDefined();

      const defaultDaPolitica = politica!.replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1");
      const imagem = bloco.match(/^\s{4}image:\s*(\S+)/m)?.[1] ?? "";
      const tagDaImagem = imagem.replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1").split(":").pop();
      const tagEhMovel = ["latest", "main", "stable"].includes(tagDaImagem ?? "");
      avaliados += 1;

      const esperado = tagEhMovel ? "always" : "missing";
      expect(
        defaultDaPolitica,
        `'${nome}' aponta para a tag ${tagEhMovel ? "MÓVEL" : "IMUTÁVEL"} '${tagDaImagem}' ` +
          `com pull_policy '${defaultDaPolitica}'. Tag móvel usa 'always' (senão a versão ` +
          `nunca chega); tag imutável usa 'missing' (senão o CRM só sobe se o GHCR estiver ` +
          `de pé). Ver docs/doctrine/packaging.md, invariante 5.`,
      ).toBe(esperado);
    }

    expect(avaliados, "o teste de pull_policy não avaliou nenhum serviço").toBe(NOSSOS.length);
  });

  it("nenhum serviço nosso cai em `latest` quando o .env não tem a chave", () => {
    const proibidos: string[] = [];

    for (const nome of NOSSOS) {
      const bloco = servicos.get(nome)!;
      const imagem = bloco.match(/^\s{4}image:\s*(\S+)/m)?.[1] ?? "";
      const padrao = imagem.replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1");
      const tag = padrao.split(":").pop();
      if (tag === "latest" || tag === "main") proibidos.push(`${nome} -> ${padrao}`);
    }

    expect(
      proibidos,
      `default para canal de desenvolvimento: ${proibidos.join(", ")}. Em produção o mínimo é ` +
        `\`:stable\` (a última release). Ver docs/doctrine/packaging.md, invariante 3.`,
    ).toEqual([]);
  });

  it("cada Dockerfile publicado declara procedência OCI e ARG APP_VERSION", () => {
    for (const arquivo of [
      "Dockerfile",
      "Dockerfile.worker",
      "Dockerfile.scheduler",
      "Dockerfile.voice-agent",
    ]) {
      const conteudo = fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
      expect(conteudo, `${arquivo} sem org.opencontainers.image.source`).toContain(
        "org.opencontainers.image.source",
      );
      expect(conteudo, `${arquivo} sem ARG APP_VERSION`).toMatch(/^ARG APP_VERSION/m);
    }
  });

  it("a versão vem depois das camadas caras em cada Dockerfile publicado", () => {
    for (const arquivo of [
      "Dockerfile",
      "Dockerfile.worker",
      "Dockerfile.scheduler",
      "Dockerfile.voice-agent",
    ]) {
      const linhas = fs.readFileSync(path.join(RAIZ, arquivo), "utf8").split("\n");
      const arg = linhas.findIndex((l) => /^ARG APP_VERSION/.test(l));
      const runsDepois = linhas.slice(arg + 1).filter((l) => /^RUN /.test(l));
      expect(runsDepois, `${arquivo}: RUN depois de ARG APP_VERSION`).toEqual([]);
    }
  });

  it("o workflow publica as quatro imagens e injeta APP_VERSION", () => {
    const wf = fs.readFileSync(path.join(RAIZ, ".github/workflows/publish-image.yml"), "utf8");
    for (const imagem of [
      "deskcommcrm",
      "deskcomm-worker",
      "deskcomm-scheduler",
      "deskcomm-voice-agent",
    ]) {
      expect(wf, `publish-image.yml não publica '${imagem}'`).toContain(`name: ${imagem}`);
    }
    expect(wf, "publish-image.yml não passa APP_VERSION como build-arg").toContain(
      "APP_VERSION=",
    );
    expect(wf, "publish-image.yml não cria o canal 'stable'").toMatch(/:stable\b/);
  });

  it("nenhum gatilho reconstrói uma tag já publicada", () => {
    const wf = fs.readFileSync(path.join(RAIZ, ".github/workflows/publish-image.yml"), "utf8");
    const gatilhos = wf.split(/^jobs:/m)[0] ?? "";
    const semComentarios = gatilhos
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");

    for (const proibido of ["release:", "workflow_run:", "schedule:", "repository_dispatch:"]) {
      expect(
        semComentarios,
        `publish-image.yml reagiria a '${proibido}' — esse gatilho pode reconstruir e MOVER uma tag de versão já publicada`,
      ).not.toContain(proibido);
    }

    // E o gatilho que precisa existir continua existindo — sem esta linha o
    // teste passaria num workflow que não publica coisa nenhuma.
    expect(semComentarios, "publish-image.yml deixou de reagir a push de tag").toMatch(
      /tags:\s*\["?v\*/,
    );
  });
});

describe("packaging — o caminho Cloudflare Tunnel (docker-compose.cloudflared.yml)", () => {
  const overlay = fs.readFileSync(path.join(RAIZ, "docker-compose.cloudflared.yml"), "utf8");
  const servicos = lerServicos(overlay);

  it("o parser enxerga o cloudflared, o caddy desligado e o app", () => {
    expect([...servicos.keys()].sort()).toEqual(["app", "caddy", "cloudflared"]);
  });

  it("o app lê o endereço de quem acessa do cabeçalho que a Cloudflare escreve", () => {
    // Sem isto, `ipDoCliente` usa o 1º salto do x-forwarded-for — que, atrás
    // da borda da Cloudflare, é o que o cliente mandou.
    expect(servicos.get("app")!).toMatch(/^\s{6}IP_DO_CLIENTE_HEADER:\s*cf-connecting-ip\s*$/m);
  });

  it("a imagem do cloudflared está pinada — nunca :latest nem tag implícita", () => {
    const bloco = servicos.get("cloudflared")!;
    const ref = (bloco.match(/^\s{4}image:\s*(\S+)/m)?.[1] ?? "").replace(
      /^\$\{[A-Z_]+:-(.+)\}$/,
      "$1",
    );
    expect(ref, "cloudflared sem image:").not.toBe("");

    if (!ref.includes("@sha256:")) {
      const depoisDoHost = ref.split("/").pop() ?? "";
      const tag = depoisDoHost.includes(":") ? depoisDoHost.split(":").pop() : null;
      expect(tag, `cloudflared sem tag: ${ref}`).toBeTruthy();
      expect(tag, `cloudflared na tag móvel: ${ref}`).not.toBe("latest");
    }

    // Tag de versão é imutável → `missing`, para a subida do túnel não ficar
    // amarrada à disponibilidade do Docker Hub.
    expect(bloco.match(/^\s{4}pull_policy:\s*(\S+)/m)?.[1]).toBe("missing");
  });
});

describe("packaging — a versão que roda é observável de fora", () => {
  it("o /api/v1/health lê APP_VERSION, e não npm_package_version", () => {
    const rota = fs.readFileSync(path.join(RAIZ, "app/api/v1/health/route.ts"), "utf8");

    expect(rota, "o health voltou a ler npm_package_version").not.toMatch(
      /version:\s*process\.env\.npm_package_version/,
    );
    expect(rota, "o health não lê process.env.APP_VERSION").toMatch(
      /version:\s*process\.env\.APP_VERSION/,
    );
  });
});
