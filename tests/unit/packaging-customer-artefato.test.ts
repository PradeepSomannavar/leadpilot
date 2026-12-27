import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const COMPOSE_PROD = path.join(ROOT, "docker-compose.prod.yml");

const compose = fs.readFileSync(COMPOSE_PROD, "utf8");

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

const services = readServices(compose);


const OURS = ["app", "worker", "scheduler", "voice-agent"] as const;

describe("packaging — the artifact that the customer installs", () => {
  it("the parser sees the 10 production services", () => {
    expect([...services.keys()].sort()).toEqual(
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

  it.each(OURS)("service '%s' declares image: — never just build:", (name) => {
    const block = services.get(name);
    expect(block, `serviço '${name}' sumiu do compose de produção`).toBeDefined();

    const hasImage = /^\s{4}image:\s*\S/m.test(block!);
    expect(
      hasImage,
      `'${name}' não declara image:. Serviço build-only é pulado por 'docker compose pull' ` +
        `e imune a 'up -d' sem --build: ele é construído na VPS do cliente e NUNCA é ` +
        `atualizado. Publique a imagem e declare image: (o build: pode ficar ao lado, ` +
        `como escape). Ver docs/doctrine/packaging.md, invariante 1.`,
    ).toBe(true);
  });

  const WITH_BUILD = ["worker", "scheduler", "voice-agent"] as const;

  it.each(WITH_BUILD)(
    "service '%s' declares build: next to image: — cheap escape (#1060)",
    (name) => {
      const block = services.get(name);
      expect(block, `serviço '${name}' sumiu do compose de produção`).toBeDefined();

      const hasBuild = /^ {4}build:/m.test(block!);
      expect(
        hasBuild,
        `'${name}' perdeu o build: ao lado do image:. Sem ele, um 'up -d' à mão numa VPS ` +
          `cuja arquitetura não é a das imagens publicadas (Oracle Ampere/ARM) morre com ` +
          `"No such image" — e o build desses três é barato, não o next-build do app. ` +
          `Ver docs/doctrine/packaging.md, invariante 1.`,
      ).toBe(true);
    },
  );

  it("service 'app' DOES NOT declare build: in production compose — on purpose (#1060)", () => {
    const block = services.get("app");
    expect(block, "serviço 'app' sumiu do compose de produção").toBeDefined();

    const hasBuild = /^ {4}build:/m.test(block!);
    expect(
      hasBuild,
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

  it("no production services are build-only", () => {
    const buildOnly = [...services.entries()]
      .filter(([, block]) => /^\s{4}build:/m.test(block) && !/^\s{4}image:\s*\S/m.test(block))
      .map(([name]) => name);

    expect(
      buildOnly,
      `serviço(s) build-only em produção: ${buildOnly.join(", ")}. ` +
        `É o defeito do 'worker' voltando: build na VPS do cliente que nenhum update alcança.`,
    ).toEqual([]);
  });

  it("every upstream image is pinned — never :latest or implicit tag", () => {
    const soltas: string[] = [];

    for (const [name, block] of services) {
      if ((OURS as readonly string[]).includes(name)) continue;
      const m = block.match(/^\s{4}image:\s*(\S+)/m);
      if (!m) continue;



      const ref = (m[1] ?? "").replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1");

      if (ref.includes("@sha256:")) continue;

      const afterDoHost = ref.split("/").pop() ?? "";
      const hasTag = afterDoHost.includes(":");
      const tag = hasTag ? afterDoHost.split(":").pop() : null;

      if (!hasTag || tag === "latest") {
        soltas.push(`${name} -> ${ref}`);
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

  it("pull_policy tracks the mutability of the tag, in both directions", () => {
    let avaliados = 0;

    for (const name of OURS) {
      const block = services.get(name)!;
      const policy = block.match(/^\s{4}pull_policy:\s*(\S+)/m)?.[1];
      expect(policy, `'${name}' não declara pull_policy`).toBeDefined();

      const defaultOfPolicy = policy!.replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1");
      const image = block.match(/^\s{4}image:\s*(\S+)/m)?.[1] ?? "";
      const tagOfImage = image.replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1").split(":").pop();
      const tagIsMovel = ["latest", "main", "stable"].includes(tagOfImage ?? "");
      avaliados += 1;

      const expected = tagIsMovel ? "always" : "missing";
      expect(
        defaultOfPolicy,
        `'${name}' aponta para a tag ${tagIsMovel ? "MÓVEL" : "IMUTÁVEL"} '${tagOfImage}' ` +
          `com pull_policy '${defaultOfPolicy}'. Tag móvel usa 'always' (senão a versão ` +
          `nunca chega); tag imutável usa 'missing' (senão o CRM só sobe se o GHCR estiver ` +
          `de pé). Ver docs/doctrine/packaging.md, invariante 5.`,
      ).toBe(expected);
    }

    expect(avaliados, "o teste de pull_policy não avaliou nenhum serviço").toBe(OURS.length);
  });

  it("none of our services fall into `latest` when the .env doesn't have the key", () => {
    const proibidos: string[] = [];

    for (const name of OURS) {
      const block = services.get(name)!;
      const image = block.match(/^\s{4}image:\s*(\S+)/m)?.[1] ?? "";
      const pattern = image.replace(/^\$\{[A-Z_]+:-(.+)\}$/, "$1");
      const tag = pattern.split(":").pop();
      if (tag === "latest" || tag === "main") proibidos.push(`${name} -> ${pattern}`);
    }

    expect(
      proibidos,
      `default para canal de desenvolvimento: ${proibidos.join(", ")}. Em produção o mínimo é ` +
        `\`:stable\` (a última release). Ver docs/doctrine/packaging.md, invariante 3.`,
    ).toEqual([]);
  });

  it("each published Dockerfile declares OCI and ARG APP_VERSION origin", () => {
    for (const file of [
      "Dockerfile",
      "Dockerfile.worker",
      "Dockerfile.scheduler",
      "Dockerfile.voice-agent",
    ]) {
      const content = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(content, `${file} sem org.opencontainers.image.source`).toContain(
        "org.opencontainers.image.source",
      );
      expect(content, `${file} sem ARG APP_VERSION`).toMatch(/^ARG APP_VERSION/m);
    }
  });

  it("version comes after expensive layers in every published Dockerfile", () => {
    for (const file of [
      "Dockerfile",
      "Dockerfile.worker",
      "Dockerfile.scheduler",
      "Dockerfile.voice-agent",
    ]) {
      const rows = fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
      const arg = rows.findIndex((l) => /^ARG APP_VERSION/.test(l));
      const runsAfter = rows.slice(arg + 1).filter((l) => /^RUN /.test(l));
      expect(runsAfter, `${file}: RUN depois de ARG APP_VERSION`).toEqual([]);
    }
  });

  it("the workflow publishes the four images and injects APP_VERSION", () => {
    const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/publish-image.yml"), "utf8");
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

  it("no trigger rebuilds an already published tag", () => {
    const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/publish-image.yml"), "utf8");
    const triggers = wf.split(/^jobs:/m)[0] ?? "";
    const withoutComments = triggers
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");

    for (const prohibited of ["release:", "workflow_run:", "schedule:", "repository_dispatch:"]) {
      expect(
        withoutComments,
        `publish-image.yml reagiria a '${prohibited}' — esse gatilho pode reconstruir e MOVER uma tag de versão já publicada`,
      ).not.toContain(prohibited);
    }



    expect(withoutComments, "publish-image.yml deixou de reagir a push de tag").toMatch(
      /tags:\s*\["?v\*/,
    );
  });
});

describe("packaging — o caminho Cloudflare Tunnel (docker-compose.cloudflared.yml)", () => {
  const overlay = fs.readFileSync(path.join(ROOT, "docker-compose.cloudflared.yml"), "utf8");
  const services = readServices(overlay);

  it("the parser sees cloudflared, caddy turned off and the app", () => {
    expect([...services.keys()].sort()).toEqual(["app", "caddy", "cloudflared"]);
  });

  it("the app reads the accessor's address from the header that Cloudflare writes", () => {


    expect(services.get("app")!).toMatch(/^\s{6}IP_DO_CLIENTE_HEADER:\s*cf-connecting-ip\s*$/m);
  });

  it("cloudflared image is pinned — never :latest or implicit tag", () => {
    const block = services.get("cloudflared")!;
    const ref = (block.match(/^\s{4}image:\s*(\S+)/m)?.[1] ?? "").replace(
      /^\$\{[A-Z_]+:-(.+)\}$/,
      "$1",
    );
    expect(ref, "cloudflared sem image:").not.toBe("");

    if (!ref.includes("@sha256:")) {
      const afterDoHost = ref.split("/").pop() ?? "";
      const tag = afterDoHost.includes(":") ? afterDoHost.split(":").pop() : null;
      expect(tag, `cloudflared sem tag: ${ref}`).toBeTruthy();
      expect(tag, `cloudflared na tag móvel: ${ref}`).not.toBe("latest");
    }



    expect(block.match(/^\s{4}pull_policy:\s*(\S+)/m)?.[1]).toBe("missing");
  });
});

describe("packaging — the version that runs is visible from the outside", () => {
  it("/api/v1/health reads APP_VERSION, not npm_package_version", () => {
    const route = fs.readFileSync(path.join(ROOT, "app/api/v1/health/route.ts"), "utf8");

    expect(route, "o health voltou a ler npm_package_version").not.toMatch(
      /version:\s*process\.env\.npm_package_version/,
    );
    expect(route, "o health não lê process.env.APP_VERSION").toMatch(
      /version:\s*process\.env\.APP_VERSION/,
    );
  });
});
