import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const TARGET_IN_CONTAINER = "/etc/caddy/sites";


const FOLDER_LOCAL = "./caddy-sites";


const PLACEHOLDER = "caddy-sites/README.caddy";

const VARIANTS = [
  { caddy: "Caddyfile", compose: "docker-compose.prod.yml" },
  { caddy: "Caddyfile.single-server", compose: "docker-compose.single-server.yml" },
] as const;

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function there(rel: string): boolean {
  return fs.existsSync(path.join(ROOT, rel));
}

function measureAmount(text: string): { numero: number; profundidade: number; ultimaApp: number; quantos: number } {
  let depth = 0;
  let lastApp = -1;
  let find: { numero: number; profundidade: number; ultimaApp: number; quantos: number } | null = null;
  let howMany = 0;
  const rows = text.split("\n");

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const content = row.trim();
    if (content.startsWith("#")) continue;
    if (/^import\s+\S*\/sites\/\*\.caddy$/.test(content)) {
      howMany += 1;
      find = { numero: i + 1, profundidade: depth, ultimaApp: lastApp, quantos: howMany };
    }
    if (content.startsWith("reverse_proxy app:3000")) lastApp = i + 1;
    depth += (row.match(/\{/g)?.length ?? 0) - (row.match(/\}/g)?.length ?? 0);
  }

  return find ?? { numero: -1, profundidade: 0, ultimaApp: lastApp, quantos: 0 };
}

function blockDoService(yaml: string, name: string): string {
  const rows = yaml.split("\n");
  const output: string[] = [];
  let inside = false;

  for (const row of rows) {
    if (row.trim() !== "" && !/^\s/.test(row)) {
      if (inside) break;
    }
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(row);
    if (header) {
      if (inside) break;
      inside = header[1] === name;
      continue;
    }
    if (inside) output.push(row);
  }
  return output.join("\n");
}

describe("the Caddy extension point (#2724)", () => {
  it("the probe sees the four files — without this nothing below measures anything", () => {
    for (const v of VARIANTS) {
      expect(there(v.caddy), `${v.caddy} não existe`).toBe(true);
      expect(there(v.compose), `${v.compose} não existe`).toBe(true);
      expect(read(v.caddy), `${v.caddy}: a sonda não enxerga o site principal`).toContain(
        "reverse_proxy app:3000",
      );
      expect(blockDoService(read(v.compose), "caddy"), `${v.compose}: parser não achou o serviço caddy`).toContain(
        "volumes:",
      );
    }

    expect(there(PLACEHOLDER), `${PLACEHOLDER} não existe`).toBe(true);
  });

  it.each(VARIANTS)("$caddy publishes files released by the operator, outside the main site", (v) => {
    const text = read(v.caddy);
    const measured = measureAmount(text);

    expect(
      measured.quantos,
      `${v.caddy} não tem UM e SÓ UM \`import ${TARGET_IN_CONTAINER}/*.caddy\`. Sem ele nada do que o\n` +
        `operador soltar em ${FOLDER_LOCAL}/ é publicado — e é essa a promessa da #2724.`,
    ).toBe(1);

    expect(
      measured.profundidade,
      `${v.caddy}: o import está dentro de um bloco {…} (profundidade ${measured.profundidade}). Ali ele\n` +
        `não declara site nenhum: o arquivo do operador vira diretiva do site principal e o adaptador\n` +
        `recusa (medido: \`unrecognized directive\`), derrubando o proxy inteiro.`,
    ).toBe(0);

    expect(
      measured.numero,
      `${v.caddy}: o import vem ANTES da última \`reverse_proxy app:3000\` — ele tem de ficar no FINAL,\n` +
        `depois do site do produto, para acrescentar sem mexer no que já existe.`,
    ).toBeGreaterThan(measured.ultimaApp);
  });

  it.each(VARIANTS)("$caddy's import points to the SAME target as $compose's bind mount", (v) => {
    const block = blockDoService(read(v.compose), "caddy");
    const mount = `${FOLDER_LOCAL}:${TARGET_IN_CONTAINER}:ro`;

    expect(
      block,
      `${v.compose}: o serviço caddy não monta \`${mount}\`. Sem o bind mount o glob não acha nada\n` +
        `dentro do contêiner e os arquivos do operador ficam invisíveis.`,
    ).toContain(mount);

    expect(
      block,
      `${v.compose}: o mount de ${FOLDER_LOCAL} não é somente-leitura. O contêiner não pode gravar em\n` +
        `arquivo de configuração que o operador mantém no host.`,
    ).toContain(`${FOLDER_LOCAL}:${TARGET_IN_CONTAINER}:ro`);

    expect(read(v.caddy)).toContain(`import ${TARGET_IN_CONTAINER}/*.caddy`);
  });

  it(".gitignore lets the operator write without becoming an update lock", () => {
    const gitignore = read(".gitignore");

    expect(
      gitignore.match(/^caddy-sites\/\*$/gm),
      `.gitignore não ignora o conteúdo de caddy-sites/. Arquivo do operador versionado =\n` +
        `atualização recusada com "parece haver mudanças locais que divergem" — o defeito da #2724.`,
    ).not.toBeNull();

    expect(
      gitignore.match(/^!caddy-sites\/README\.caddy$/gm),
      `.gitignore apagou a exceção do placeholder: sem ele a pasta some do clone, o diretório\n` +
        `montado não existe em instalação nova e o operador não tem onde soltar o arquivo.`,
    ).not.toBeNull();
  });

  it("the versioned placeholder does not publish any website and keeps the glob filled", () => {
    const content = read(PLACEHOLDER);
    const withContent = content
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "");

    expect(withContent.length, `${PLACEHOLDER} está vazio`).toBeGreaterThan(0);
    expect(
      withContent.filter((l) => !l.startsWith("#")),
      `${PLACEHOLDER} tem linha fora de comentário. Ele é versionado e parseado pelo Caddy em TODO o\n` +
        `parque: uma linha ativa nele publica um site a partir do repositório, que é o inverso da #2724.`,
    ).toEqual([]);



    expect(PLACEHOLDER.endsWith(".caddy")).toBe(true);
    expect(content, "o placeholder não explica onde o operador solta o arquivo").toContain(FOLDER_LOCAL);
  });

  it.each(VARIANTS)("the $compose caddy enters the extra services' own network", (v) => {
    expect(
      blockDoService(read(v.compose), "caddy"),
      `${v.compose}: o serviço caddy não está na rede caddy-sites`,
    ).toMatch(/networks: \[[^\]]*\bcaddy-sites\b[^\]]*\]|^ {6}caddy-sites: \{\}$/m);
  });

  it("the network of extra services is declared by the base, next to the internal", () => {
    expect(read("docker-compose.prod.yml")).toMatch(/^networks:\n(?: {2}.*\n| {4}.*\n)*? {2}caddy-sites:\n/m);
  });

  it.each([PLACEHOLDER, "hostgator-setup-kit/README.md"])("%s's step by step recharges without dropping and uses its own network", (file) => {
    const text = read(file);


    expect(text, `${file}: o passo a passo não recarrega com caddy reload`).toContain("caddy reload");
    expect(text, `${file}: o passo a passo não confere com caddy validate`).toContain("caddy validate");
    expect(text, `${file}: o passo a passo ainda manda reiniciar o proxy`).not.toMatch(
      /docker compose -f docker-compose\.prod\.yml restart caddy/,
    );
    expect(text, `${file}: o serviço extra ainda vai para a rede interna do CRM`).not.toContain(
      "--network <nome-do-projeto>_internal",
    );
    expect(text).toContain("<nome-do-projeto>_caddy-sites");
  });

  it.each(VARIANTS)("the configuration that already existed is still standing in $caddy", (v) => {
    const text = read(v.caddy);
    expect(text, "o site principal sumiu").toContain("{$DOMAIN} {");
    expect(text, "o gzip sumiu").toContain("encode gzip");
    expect(text, "a rota do webhook global do WAHA perdeu a recusa 403").toContain(
      "@waha_global path /api/v1/webhooks/waha",
    );
    expect(text, "o respond 403 do webhook global sumiu").toContain("respond @waha_global 403");
    expect(text, "o app deixou de ser publicado").toContain("reverse_proxy app:3000");

    const block = blockDoService(read(v.compose), "caddy");


    const caddyfileMounted = `./${v.caddy}:/etc/caddy/Caddyfile:ro`;
    expect(
      block,
      `${v.compose}: o bind mount do Caddyfile principal sumiu do serviço caddy`,
    ).toContain(caddyfileMounted);
    expect(block, "os volumes do Caddy perderam a persistência de certificado").toContain("caddy-data:/data");
  });
});
