import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { filePrefix } from "@/components/auth/RecoveryCodesPanel";
import { DEFAULT_APP_NAME, resolveBranding } from "@/lib/branding";

const ROOT = process.cwd();

describe("resolveBranding", () => {
  it("falls to default when there is no brand configured", () => {
    expect(resolveBranding(undefined, undefined)).toEqual({
      name: DEFAULT_APP_NAME,
      logoUrl: null,
      initial: "D",
    });
  });

  it("treats empty string and only spaces as absence of mark", () => {
    expect(resolveBranding("", "").name).toBe(DEFAULT_APP_NAME);
    expect(resolveBranding("   ", "   ").name).toBe(DEFAULT_APP_NAME);
    expect(resolveBranding("   ", "   ").logoUrl).toBeNull();
  });

  it("uses the configured brand and derives the initial", () => {
    const b = resolveBranding("  Vendas Turbo  ", "  https://cdn.exemplo.com/logo.svg  ");
    expect(b.name).toBe("Vendas Turbo");
    expect(b.logoUrl).toBe("https://cdn.exemplo.com/logo.svg");
    expect(b.initial).toBe("V");
  });

  it("keeps the name but dispenses with the logo when only the name is configured", () => {
    const b = resolveBranding("Acme CRM", undefined);
    expect(b.name).toBe("Acme CRM");
    expect(b.logoUrl).toBeNull();
  });

  it("does not part code point when deriving the initial", () => {


    expect(resolveBranding("🚀 Foguete", null).initial).toBe("🚀");
    expect(resolveBranding("Ótimo CRM", null).initial).toBe("Ó");
  });
});

describe("white-label guard (self-host)", () => {
  const branding = fs.readFileSync(path.join(ROOT, "lib/branding.ts"), "utf8");
  const publicEnvScript = fs.readFileSync(
    path.join(ROOT, "app/public-env-script.tsx"),
    "utf8",
  );
  const layoutRoot = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");

  it("does not use NEXT_PUBLIC_ prefix for the tag", () => {
    expect(branding).not.toMatch(/NEXT_PUBLIC_APP_(NAME|LOGO_URL)/);
    expect(publicEnvScript).not.toMatch(/NEXT_PUBLIC_APP_(NAME|LOGO_URL)/);
  });

  it("injects the tag at runtime via PublicEnvScript", () => {
    expect(publicEnvScript).toMatch(/APP_NAME:\s*marca\.name/);
    expect(publicEnvScript).toMatch(/APP_LOGO_URL:\s*marca\.logoUrl/);
  });

  it("the payload tag comes from the resolver, not `.env` by another name", () => {
    expect(publicEnvScript).not.toMatch(/APP_(NAME|LOGO_URL):\s*env\./);
    expect(layoutRoot).toMatch(/<PublicEnvScript\s+marca=\{/);
    expect(layoutRoot).toMatch(/marcaResolvida\(\)/);
  });

  it("the root layout resolves the tag ONCE for the four consumers", () => {
    expect(
      layoutRoot.match(/await marcaResolvida\(\)/g) ?? [],
      "os quatro consumidores do layout raiz são `generateMetadata` (aba), " +
        "`EstiloDaMarca` (cor), `MarcaNoNavegador` (`window.__PUBLIC_ENV__`) e " +
        "`MarcaDosClientComponents` (o contexto que os `\"use client\"` leem). " +
        "Consumidor a mais é legítimo — atualize o número. Consumidor a MENOS " +
        "significa que alguém voltou a montar a pilha por fora.",
    ).toHaveLength(4);
  });

  it("client components are branded by PROP, not by browser-only font", () => {
    expect(layoutRoot).toMatch(/<InstallationBrandingProvider\s+marca=\{/);
    expect(layoutRoot).toMatch(/<MarcaDosClientComponents>\s*\n\s*<ThemeProvider>\{children\}/);
  });
});

describe("recovery codes file name", () => {

  it("derives the prefix from the brand, without accent and without space", () => {
    expect(filePrefix("Vendas Turbo")).toBe("vendas-turbo");
    expect(filePrefix("Ótima Gestão")).toBe("otima-gestao");
    expect(filePrefix(DEFAULT_APP_NAME)).toBe("deskcommcrm");
  });

  it("does not return dangling or repeated hyphens", () => {

    expect(filePrefix("  Acme // CRM!  ")).toBe("acme-crm");
  });

  it("falls in 'crm' when the tag has no usable character", () => {


    expect(filePrefix("🚀")).toBe("crm");
    expect(filePrefix("")).toBe("crm");
  });
});

type CategoryOfBrand =


  | "PROTOCOLO"


  | "INFRA"


  | "DIVIDA"

  | "DEV"

  | "PADRAO";

type EntryOfBrand = {
  categoria: CategoryOfBrand;

  motivo: string;

  fase?: number;

  marcas: string[];
};

const BRAND_FROZEN: Record<string, EntryOfBrand> = {

  "lib/ai/points/subscription-pkce.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "`agent_name_hint` identifica o aplicativo auto-hospedado durante a autorização SIWC da OpenAI; não é o nome apresentado nas telas do CRM. O fluxo de login depende deste identificador de produto.",
    marcas: ["deskcommcrm"],
  },
  "lib/webhooks/subscription.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "header que o webhook de ENTRADA exige de quem envia. Renomear invalida a assinatura de todo integrador já configurado, e o sintoma para ele é 401 sem explicação. A rota que confere e a tela que ensina importam ESTA constante — o literal não se repete mais em nenhuma das duas",
    marcas: ["x-deskcomm-signature"],
  },
  "lib/automation/actions/call-webhook.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "headers do webhook de SAÍDA. O receptor do cliente lê o nome exato para rotear e para conferir o HMAC; renomear faz o payload chegar e ser descartado calado",
    marcas: ["x-deskcomm-event", "x-deskcomm-signature"],
  },
  "lib/automation/actions/call-webhook.test.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "é a guarda do contrato acima: este teste é o que reprova quem renomear o header. Trocar a string aqui para 'limpar a marca' desarmaria a única proteção que o contrato tem",
    marcas: ["x-deskcomm-event", "x-deskcomm-signature", "x-deskcomm-signature", "x-deskcomm-signature"],
  },
  "lib/mcp/server.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "nome do servidor MCP, que o cliente (Claude Desktop e afins) grava na própria configuração. Renomear derruba as conexões já configuradas de quem usa",
    marcas: ["deskcomm-crm"],
  },
  "lib/mcp/external-server/call.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "clientInfo do handshake `initialize` do MCP que este cliente manda ao servidor REMOTO: ele registra quem conectou e é comum haver regra de acesso por identificação do cliente lá do lado. Não é texto de interface — a tela nunca mostra — e renomear muda a identidade reportada no fio do protocolo. E os cabeçalhos `X-Deskcomm-Contato-*`/`X-Deskcomm-Canal` (#2147): o servidor externo FILTRA os dados do cliente da conversa por esses nomes exatos; renomear faz o servidor deixar de achar a identidade e, conforme a implementação dele, responder sem filtro",
    marcas: ["deskcomm-crm", "x-deskcomm-canal", "x-deskcomm-contato-id", "x-deskcomm-contato-telefone"],
  },
  "lib/mcp/external-server/external.test.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "é a guarda do contrato acima (#2147): o teste de não-forjamento tenta passar os nomes `X-Deskcomm-*` por argumento de ferramenta, em caixas diferentes, e confere o que chega no fio. Trocar a string aqui desarmaria a prova de que o argumento não alcança o cabeçalho",
    marcas: [
      "x-deskcomm-canal",
      "x-deskcomm-contato-id",
      "x-deskcomm-contato-id",
      "x-deskcomm-contato-telefone",
      "x-deskcomm-contato-telefone",
      "x-deskcomm-extra",
      "x-deskcomm-extra",
    ],
  },
  "lib/supabase/admin.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "`X-Client-Info` enviado ao Supabase — identifica o cliente nos logs e na telemetria DELES. Não é texto de interface e nunca chega ao usuário",
    marcas: ["deskcomm-crm"],
  },
  "lib/wacalls/events-bridge.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "X-Client-Id enviado ao processo WaCalls (spec 18) — identifica o worker como o operador dono da conexão SSE nos logs e na lógica de exclusividade de chamada dele. Não é texto de interface e nunca chega ao usuário",
    marcas: ["deskcomm-worker"],
  },
  "lib/nuvemshop/config.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "User-Agent exigido pela Nuvemshop, que identifica a aplicação registrada na plataforma deles. Trocar pelo nome do revendedor descreveria uma aplicação que não existe lá",
    marcas: ["deskcommcrm"],
  },
  "lib/calendar/google/event.ts": {
    categoria: "PROTOCOLO",
    motivo:
      "sufixo do `iCalUID` e prefixo das `extendedProperties` que GRAVAMOS dentro do Google Calendar do cliente. É por essa string que reconhecemos, meses depois, quais eventos daquela agenda vieram do CRM — e é o que impede o laço de eco. Trocar pela marca do revendedor faz todo evento já criado deixar de ser reconhecido, e o sintoma é compromisso fantasma ocupando horário, sem erro nenhum",
    marcas: ["deskcomm", "deskcomm.app"],
  },


  "app/layout.tsx": {
    categoria: "INFRA",
    motivo:
      "chave de localStorage do tema, lida no script anti-flash. Renomear faz todo mundo voltar ao tema claro no próximo acesso — e o par com lib/theme.tsx tem de mudar junto",
    marcas: ["deskcomm-theme"],
  },
  "lib/theme.tsx": {
    categoria: "INFRA",
    motivo: "a mesma chave de localStorage do script do layout; as duas são um par só",
    marcas: ["deskcomm-theme"],
  },
  "lib/supabase/browser.ts": {
    categoria: "INFRA",
    motivo:
      "nome do cookie de sessão. Renomear invalida a sessão de todo usuário logado no momento da atualização — o `update.sh` do clone viraria um logout em massa",
    marcas: ["sb-deskcomm-auth"],
  },
  "lib/supabase/server.ts": {
    categoria: "INFRA",
    motivo: "o mesmo cookie de sessão, lido no servidor; tem de casar com o do browser",
    marcas: ["sb-deskcomm-auth"],
  },
  "lib/supabase/identity-validated.test.ts": {
    categoria: "INFRA",
    motivo:
      "duplo de teste que monta o cookie de sessão para conferir que a chave do cache curto é o hash dos cookies. O nome tem de ser o mesmo de `lib/supabase/server.ts` e `browser.ts`, senão o teste validaria uma chave que produção nunca vê",
    marcas: ["sb-deskcomm-auth", "sb-deskcomm-auth"],
  },
  "lib/impersonate/cookie.ts": {
    categoria: "INFRA",
    motivo:
      "nome do cookie de impersonação. Renomear deixa órfã a sessão de suporte já aberta, e o operador fica preso na conta do tenant sem o cookie que o traz de volta",
    marcas: ["deskcomm-impersonate"],
  },
  "lib/impersonate/cookie-edge.ts": {
    categoria: "INFRA",
    motivo: "o mesmo cookie de impersonação, na cópia que o middleware edge consegue importar",
    marcas: ["deskcomm-impersonate"],
  },

  "hooks/ai/useDebugToggle.ts": {
    categoria: "INFRA",
    motivo:
      "chave de localStorage do modo de depuração das citações da IA — irmã de `deskcomm-theme` em lib/theme.tsx. Não é texto de interface: renomear só faz quem já tinha o modo ligado perdê-lo, e o par leitura/escrita teria de mudar junto",
    marcas: ["deskcomm.show_ai_citations"],
  },


  "lib/email/templates/ai-budget-alarm.tsx": {
    categoria: "DIVIDA",
    fase: 7,
    motivo:
      "template sem caminho de produção: sem rota em app/api/v1/cron/, sem linha no docker/scheduler/entrypoint.sh e, desde a limpeza do teto de orçamento (0159), sem chamador NENHUM — o único era workers/ai-budget-checker.cron.ts, que foi apagado por nunca ter tido agendador. Marcar isto não muda nada que um usuário veja, e a única 'prova' possível seria invocar a função à mão — o que prova a função, não o produto. Sai quando o alarme ganhar cron de verdade (ou quando o template for apagado junto)",
    marcas: ["deskcommcrm"],
  },


  "app/actions/settings/smtp.test.ts": {
    categoria: "DEV",
    motivo:
      "o caso medido da issue #2804 usa o nome do contêiner da stack local (que carrega a marca do produto) para provar que o `_` do nome de contêiner é ACEITO e chega à escrita; é fixture de teste e não embarca na imagem",
    marcas: ["supabase_inbucket_deskcomm-crm"],
  },
  "lib/agent-engine/agent/draft-reply.test.ts": {
    categoria: "DEV",
    motivo: "nome de agente numa fixture de teste ('Bot Deskcomm'); não sai da suíte",
    marcas: ["deskcomm"],
  },
  "lib/system/changelog.test.ts": {
    categoria: "DEV",
    motivo:
      "fixture que reproduz o CHANGELOG real, incluindo as URLs do repositório no GitHub. A marca aqui é o nome do repositório upstream, que o clone não renomeia",
    marcas: ["deskcommcrm", "deskcommcrm", "deskcommcrm"],
  },


  "lib/branding.ts": {
    categoria: "PADRAO",
    motivo:
      "é a DEFINIÇÃO de DEFAULT_APP_NAME — o valor que aparece quando o operador não configurou marca nenhuma. Se esta linha sumir, some o padrão",
    marcas: ["deskcommcrm"],
  },





};

const RAIZES_VARRIDAS = ["app", "components", "hooks", "lib", "workers"] as const;

function rowsThatCount(source: string): string[] {
  const useful: string[] = [];
  for (const row of source.split("\n")) {
    const start = row.trimStart();
    if (start.startsWith("//") || start.startsWith("*") || start.startsWith("/*")) continue;
    useful.push(row);
  }
  return useful;
}

function brandsInText(source: string): string[] {
  const achadas: string[] = [];
  for (const row of rowsThatCount(source)) {
    for (const casada of row.matchAll(/[\w@.-]*deskcomm[\w@.-]*/gi)) {


      achadas.push(casada[0].toLowerCase().replace(/^[.-]+/, "").replace(/[.-]+$/, ""));
    }
  }
  return achadas.sort();
}

const HOST_IN_URL = /https?:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi;

const HOST_NU_IN_STRING =
  /["'`](?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com\.br|com|net|org|io|app|dev|ai|co|cloud|br|me|tv|edu|gov|info|xyz|site|online|shop|store))(?![a-z0-9_-])/gi;

const TLDS_RESERVED = /\.(test|invalid|local|localhost|example)$/i;
const EXAMPLE_RFC_2606 = /(^|\.)example\.(com|net|org)$/i;

function hostsInText(source: string): string[] {
  const achados = new Set<string>();
  for (const row of rowsThatCount(source)) {
    for (const m of row.matchAll(HOST_IN_URL)) {
      const host = m[1];
      if (host) achados.add(host.toLowerCase());
    }
    for (const m of row.matchAll(HOST_NU_IN_STRING)) {
      const host = m[1];
      if (host) achados.add(host.toLowerCase());
    }
  }
  return [...achados].filter((h) => !TLDS_RESERVED.test(h) && !EXAMPLE_RFC_2606.test(h)).sort();
}

function filesVarridos(
  dir: string,
  options: { comDesign?: boolean; comTeste?: boolean } = {},
): string[] {
  const withDesign = options.comDesign ?? false;
  const withTeste = options.comTeste ?? true;
  const alvos: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (!withDesign && rel.startsWith("app/design")) continue;
    if (entry.isDirectory()) {
      alvos.push(...filesVarridos(rel, options));
      continue;
    }
    if (!rel.endsWith(".ts") && !rel.endsWith(".tsx")) continue;
    if (!withTeste && /\.(test|spec)\.tsx?$/.test(rel)) continue;
    alvos.push(rel);
  }
  return alvos;
}

describe("hardcoded brand turnstile", () => {
  const byRoot = new Map(RAIZES_VARRIDAS.map((r) => [r, filesVarridos(r)]));
  const alvos = [...byRoot.values()].flat();
  const foundLocal = new Map<string, string[]>();
  for (const file of alvos) {
    const brands = brandsInText(fs.readFileSync(path.join(ROOT, file), "utf8"));
    if (brands.length > 0) foundLocal.set(file, brands);
  }

  it("the scan reaches the five roots — otherwise the rest proves nothing", () => {
    for (const [root, files] of byRoot) {
      expect(files.length, `${root}/ não devolveu arquivo nenhum`).toBeGreaterThan(0);
    }
    expect(alvos.length).toBeGreaterThan(500);
    expect(alvos.filter((f) => f.endsWith(".ts")).length).toBeGreaterThan(100);
    expect(alvos.filter((f) => f.endsWith(".tsx")).length).toBeGreaterThan(100);
  });

  it("catches the brand in any box and inside identifier", () => {


    expect(brandsInText(`a.download = "deskcommcrm-recovery-codes.txt";`)).toEqual([
      "deskcommcrm-recovery-codes.txt",
    ]);
    expect(brandsInText(`href="mailto:suporte@deskcomm.app"`)).toEqual(["suporte@deskcomm.app"]);
    expect(brandsInText(`const k = "sb-DESKCOMM-auth";`)).toEqual(["sb-deskcomm-auth"]);
  });

  it("ignores comment, but does not confuse `//` of URL with comment", () => {


    expect(brandsInText(`  // fala do DeskcommCRM`)).toEqual([]);
    expect(brandsInText(` * fala do DeskcommCRM`)).toEqual([]);
    expect(brandsInText(`const u = "https://deskcomm.app/x";`)).toEqual(["deskcomm.app"]);
    expect(brandsInText(`fetch(url); // manda pro DeskcommCRM`)).toEqual(["deskcommcrm"]);
  });

  it("no file outside the list sets the mark", () => {
    const newValue = [...foundLocal.keys()].filter((f) => !(f in BRAND_FROZEN));
    expect(
      newValue,
      `Marca hardcoded em arquivo que não está congelado.\n` +
        `Use branding() de lib/branding.ts — ou, se for identificador técnico\n` +
        `(header, cookie, storage), declare em MARCA_CONGELADA com categoria e motivo:\n` +
        newValue.map((f) => `  ${f}  ${JSON.stringify(foundLocal.get(f))}`).join("\n"),
    ).toEqual([]);
  });

  it("frozen file did not gain or lose marks without the list following", () => {
    const divergentes: string[] = [];
    for (const [file, entry] of Object.entries(BRAND_FROZEN)) {
      const current = foundLocal.get(file) ?? [];
      const frozen = [...entry.marcas].sort();
      if (JSON.stringify(current) !== JSON.stringify(frozen)) {
        divergentes.push(`  ${file}\n    lista: ${JSON.stringify(frozen)}\n    disco: ${JSON.stringify(current)}`);
      }
    }
    expect(
      divergentes,
      `O conjunto de marcas mudou num arquivo congelado.\n` +
        `Ganhou marca: é ocorrência NOVA — tire do código.\n` +
        `Perdeu marca: a dívida encolheu — atualize (ou apague) a linha da lista.\n` +
        divergentes.join("\n"),
    ).toEqual([]);
  });

  it("the list does not store files that no longer have any tags", () => {


    const obsoletos = Object.keys(BRAND_FROZEN).filter((f) => !foundLocal.has(f));
    expect(
      obsoletos,
      `Estes arquivos não têm mais marca — apague a linha de MARCA_CONGELADA:\n` +
        obsoletos.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("every entry declares category and explains why", () => {
    const valid: CategoryOfBrand[] = ["PROTOCOLO", "INFRA", "DIVIDA", "DEV", "PADRAO"];
    const ruins = Object.entries(BRAND_FROZEN)
      .filter(([, e]) => !valid.includes(e.categoria) || e.motivo.trim().length < 40)
      .map(([f]) => f);
    expect(ruins, `entrada sem categoria válida ou sem justificativa escrita:\n  ${ruins.join("\n  ")}`).toEqual([]);
  });

  it("Phase 4 has closed: there is a debt left, and it states why it was left", () => {
    const dividas = Object.entries(BRAND_FROZEN)
      .filter(([, e]) => e.categoria === "DIVIDA")
      .map(([file]) => file);
    expect(
      dividas,
      "a Fase 4 zerou as dívidas de marca, exceto o alarme de orçamento de IA " +
        "(que não tem caminho de produção). Dívida nova aqui precisa de decisão, " +
        "não de mais uma linha na lista.",
    ).toEqual(["lib/email/templates/ai-budget-alarm.tsx"]);
  });

  it("every DEBT names the phase that resolves it, and only DEBT has a phase", () => {


    const withoutPhase = Object.entries(BRAND_FROZEN)
      .filter(([, e]) => (e.categoria === "DIVIDA") !== (typeof e.fase === "number"))
      .map(([f]) => f);
    expect(withoutPhase, `DIVIDA sem fase, ou fase declarada onde não é dívida:\n  ${withoutPhase.join("\n  ")}`).toEqual([]);
  });
});

describe("brand ratchet on what GoTrue renders", () => {

  function withoutCommentsHtml(source: string): string {
    return source.replace(/<!--[\s\S]*?-->/g, "");
  }

  function withoutCommentsToml(source: string): string {
    return source
      .split("\n")
      .filter((row) => !row.trimStart().startsWith("#"))
      .join("\n");
  }

  const ALVOS: { arquivo: string; limpar: (f: string) => string }[] = [
    { arquivo: "supabase/templates/confirmation.html", limpar: withoutCommentsHtml },
    { arquivo: "supabase/templates/recovery.html", limpar: withoutCommentsHtml },
    { arquivo: "supabase/config.toml", limpar: withoutCommentsToml },
  ];

  const FROZEN_SUPABASE: Record<string, EntryOfBrand> = {
    "supabase/config.toml": {
      categoria: "DEV",
      motivo:
        "config do Supabase LOCAL (o `supabase start` de dev e do CI). NÃO embarca na imagem e NÃO alcança clone nenhum: um self-hoster usa um projeto na nuvem do Supabase, cuja config de auth vem do brand-emails.sh, ou um GoTrue próprio, que lê env. `project_id` ainda nomeia os contêineres locais (supabase_auth_deskcomm-crm) e os assuntos são o que a suíte local envia",
      marcas: ["deskcomm-crm", "deskcommcrm", "deskcommcrm"],
    },
  };

  const foundHere = new Map<string, string[]>();
  for (const { arquivo: file, limpar: clean } of ALVOS) {
    const brands = brandsInText(clean(fs.readFileSync(path.join(ROOT, file), "utf8")));
    if (brands.length > 0) foundHere.set(file, brands);
  }

  it("scanned files exist and templates have placeholder", () => {
    for (const { arquivo: file } of ALVOS) {
      expect(fs.existsSync(path.join(ROOT, file)), `${file} sumiu`).toBe(true);
    }
    for (const template of ["supabase/templates/confirmation.html", "supabase/templates/recovery.html"]) {
      const text = fs.readFileSync(path.join(ROOT, template), "utf8");
      expect(text, `${template} não substitui a marca`).toContain("__APP_NAME__");
      expect(text, `${template} não substitui o accent`).toContain("__ACCENT__");
    }
  });

  it("HTML comment doesn't count, and `-->` in the middle of the line doesn't swallow the rest", () => {
    expect(brandsInText(withoutCommentsHtml("<!-- fala do DeskcommCRM -->"))).toEqual([]);
    expect(brandsInText(withoutCommentsHtml("<!--\n  DeskcommCRM\n  em várias linhas\n-->"))).toEqual([]);

    expect(brandsInText(withoutCommentsHtml("<!-- nota --> Sua conta no DeskcommCRM"))).toEqual([
      "deskcommcrm",
    ]);

    expect(brandsInText(withoutCommentsHtml("<p>conta no DeskcommCRM</p>"))).toEqual(["deskcommcrm"]);
  });

  it("TOML comment does not count, but `#` inside a string does not become a comment", () => {
    expect(brandsInText(withoutCommentsToml("# Supabase CLI config — DeskcommCRM"))).toEqual([]);
    expect(brandsInText(withoutCommentsToml('cor = "#506d48"  # DeskcommCRM'))).toEqual([
      "deskcommcrm",
    ]);
    expect(brandsInText(withoutCommentsToml('subject = "Olá — DeskcommCRM"'))).toEqual(["deskcommcrm"]);
  });

  it("no GoTrue files pin the tag out of the list", () => {
    const newValue = [...foundHere.keys()].filter((f) => !(f in FROZEN_SUPABASE));
    expect(
      newValue,
      `Marca hardcoded em arquivo que o GoTrue renderiza.\n` +
        `Use o placeholder __APP_NAME__ (no installer substitution any more):\n` +
        newValue.map((f) => `  ${f}  ${JSON.stringify(foundHere.get(f))}`).join("\n"),
    ).toEqual([]);
  });

  it("the GoTrue list does not save files that no longer have a tag", () => {
    const obsoletos = Object.keys(FROZEN_SUPABASE).filter((f) => !foundHere.has(f));
    expect(obsoletos, `apague a linha destes de CONGELADO_SUPABASE:\n  ${obsoletos.join("\n  ")}`).toEqual([]);
  });

  it("frozen GoTrue file did not change set without the list following", () => {
    for (const [file, entry] of Object.entries(FROZEN_SUPABASE)) {
      expect(foundHere.get(file) ?? [], file).toEqual([...entry.marcas].sort());
    }
  });

  it("the two email templates have no brand — it is the state that defends itself", () => {


    expect(foundHere.has("supabase/templates/confirmation.html")).toBe(false);
    expect(foundHere.has("supabase/templates/recovery.html")).toBe(false);
  });
});

type CategoryOfHost =

  | "FORNECEDOR"

  | "CONSOLE"

  | "AMOSTRA"

  | "PLATAFORMA"

  | "PROTOCOLO"





  | "AUTORIDADE"








  | "RECONHECIMENTO";

type EntryOfHost = { categoria: CategoryOfHost; motivo: string };

const HOSTS_DECLARED: Record<string, EntryOfHost> = {

  "github.com": {
    categoria: "PLATAFORMA",
    motivo:
      "link manual para o runbook de atualização Docker em `app/app/settings/atualizacao/_components/UpdatePanel.tsx`; o app não faz requisições a este host, é o operador quem abre o documento no navegador.",
  },
  "loja.exemplo": {
    categoria: "AMOSTRA",
    motivo:
      "exemplo de LINK na prévia de variável (`lib/variables/preview.ts`): mostra a quem opera o formato do valor que entra no texto. O produto nunca faz requisição para este host — é amostra, no mesmo sentido do `wa.me` da tela de Conversões.",
  },
  "chatgpt.com": {
    categoria: "CONSOLE",
    motivo:
      "é o serviço da conta ChatGPT que o operador abre para conectar a assinatura. O produto não faz requests para este host; a consulta do catálogo e a inferência SIWC usam a API pública oficial em api.openai.com.",
  },

  "fcm.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "serviço de push do Chrome, Edge Android, Opera e Samsung Internet: o servidor faz POST no endpoint da inscrição (`lib/notifications/web_push.ts`), e só hosts de `lib/notifications/push-services.ts` são aceitos. O destino é do fornecedor do navegador, não da instalação.",
  },
  "updates.push.services.mozilla.com": {
    categoria: "FORNECEDOR",
    motivo:
      "serviço de push do Firefox: o mesmo papel do FCM para inscrições feitas no Firefox, listado em `lib/notifications/push-services.ts`. Trocar pelo domínio do revendedor faria o aviso não chegar a aparelho nenhum.",
  },
  "datamanager.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo: "endpoint oficial da Google Data Manager API: recebe conversões e consulta o processamento na conta autorizada pela própria organização. O destino pertence ao fornecedor e não à instalação do CRM.",
  },
  "meet.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint oficial da Google Meet REST API (`POST /v2/spaces`, em `lib/calendar/google/transport.ts`): é o DESTINO do request que cria a sala de reunião com acesso aberto (#2063), com o token da própria organização. Diferente de `meet.google.com` — que é o LINK de convite, e por isso entra como PLATAFORMA em CONFERÊNCIA —, este é host que o produto BUSCA: trocar pelo domínio do revendedor faria a chamada não chegar a lugar nenhum, e a sala nunca seria criada.",
  },

  "maps.google.com": {
    categoria: "PLATAFORMA",
    motivo:
      "link de mapa que `lib/messaging/location.ts` monta com as coordenadas do pino que o CLIENTE mandou pelo WhatsApp: é o que o atendente toca para ver o endereço de entrega e o que o agente lê. O código não chama o host; o celular abre o app de mapas. Trocar pelo domínio do revendedor não abriria mapa nenhum.",
  },

  "brasilapi.com.br": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint público da BrasilAPI (`lib/brasil-api/client.ts`) que devolve os dados cadastrais de um CNPJ. É o destino do request, só chamado com o módulo de empresas ligado e só para o CNPJ que alguém da organização cadastrou ou importou; trocar pelo domínio do revendedor faria a consulta não chegar a lugar nenhum.",
  },

  "maps.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da Geocoding API do Google (`lib/maps/geocodificacao.ts`), chamado com a chave da PRÓPRIA organização para transformar as coordenadas do pino em rua e cidade aproximadas. É o destino do request: trocar pelo domínio do revendedor faria a chamada não chegar a lugar nenhum. Sem chave cadastrada, o código não fala com ele.",
  },

  "api.apify.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da plataforma que roda o crawler do Google Places (`lib/prospecting/provider.ts`). É o destino do request, com a chave da PRÓPRIA organização — trocar pelo domínio do revendedor quebraria a chamada, e esconder o nome não esconde para onde o dado vai.",
  },

  "api.scavio.dev": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API da Scavio que busca os lugares do Google Maps (`lib/prospecting/provider-scavio.ts`), só para a organização que escolheu `scavio` em `settings.prospecting.provider`. É o destino do request, com a chave da PRÓPRIA organização — trocar pelo domínio do revendedor quebraria a chamada.",
  },

  "s.whatsapp.net": {
    categoria: "PROTOCOLO",
    motivo:
      "sufixo do JID do WhatsApp. Aparece em `lib/waha/resolve-contact-whatsapp-id.ts` desde antes desta régua existir, num `endsWith` que distingue `@lid`, `@c.us` e `@s.whatsapp.net` — é o protocolo do WhatsApp falando, não endereço que o produto chama nem palavra de interface. Trocar pela marca do revendedor faz o CRM deixar de reconhecer o identificador que o próprio WhatsApp manda.",
  },

  "api.openai.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API pública da OpenAI para embeddings, transcrição e os fluxos Sign in with ChatGPT (catálogo de modelos e inferência). É o destino dos requests: trocar pelo domínio do revendedor faria as chamadas não chegarem a lugar nenhum.",
  },
  "auth.openai.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint de autorização OAuth da OpenAI usado pelo login por PKCE da assinatura (`lib/ai/points/subscription-pkce.ts`): é onde o fluxo troca o code pelo token e renova o acesso. É o destino do request, iniciado pelo próprio usuário na tela de Sistema — trocar pelo domínio do revendedor faria o login não chegar a lugar nenhum.",
  },
  "api.typesafe.ai": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint do System One (`lib/ai/decision/customer.ts`) — o modelo que devolve decisão tipada em vez de texto, usado hoje no medidor de clima da conversa e na validação da chave dele (`GET /v1/models`, em lib/ai/provider-validators.ts). É o destino do request, com a chave da PRÓPRIA organização: trocar pelo domínio do revendedor faria a chamada não chegar a lugar nenhum. Mesma razão das outras entradas de FORNECEDOR, e vale registrar que a allowlist de egress deriva DESTA base (`baseDaApiDoJev()`), então esconder o nome aqui quebraria também a contenção de saída.",
  },
  "api.anthropic.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API da Anthropic (contagem de tokens e a prova de credencial da tela de configuração). Mesma razão: é o destino, não texto de interface.",
  },
  "openrouter.ai": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da OpenRouter nos três caminhos que falam com ela (runtime, catálogo de modelos e prova de crédito). O `HTTP-Referer` da atribuição NÃO mora aqui — sai de env (OPENROUTER_APP_URL), e quem o defende é tests/unit/openrouter-atribuicao.test.ts.",
  },
  "models.dev": {
    categoria: "FORNECEDOR",
    motivo:
      "catálogo público consultado pelo cron para descobrir IDs nativos, preços e capacidades da OpenAI e Anthropic. É destino fixo de leitura de metadados, sem credenciais nem dados de organizações; não é domínio de uma instalação ou revendedor.",
  },
  "api.deepseek.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API da DeepSeek (OpenAI-compatível) no registry de produção, no runtime de ensaio, no validador de chave e na prova de crédito. É o destino do request, não texto de interface; trocar pelo domínio do revendedor faria a chamada não chegar.",
  },
  "api.elevenlabs.io": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API do ElevenLabs nos três caminhos que falam com ela: síntese da voz do agente (`lib/ai/voice/sintetizar.ts`), transcrição pelo Scribe (`lib/messaging/media/transcription-elevenlabs.ts`) e validação da chave (`GET /v1/voices`, em lib/ai/provider-validators.ts). É o destino do request, com a chave da PRÓPRIA organização; trocar pelo domínio do revendedor faria a chamada não chegar.",
  },
  "router.requesty.ai": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da Requesty (roteador OpenAI-compatível) no registry de produção, no runtime de ensaio, no validador de chave e na prova de crédito. É o destino do request, não texto de interface.",
  },
  "generativelanguage.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API Gemini (visão e tradução). Domínio do fornecedor, sem alternativa que não seja proxy nosso.",
  },
  "graph.facebook.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da Graph API do WhatsApp Cloud — 6 arquivos: envio de template, sincronização de modelos, validação de credencial, conversões e insights. É contrato da Meta, não escolha nossa.",
  },
  "api.telegram.org": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da Bot API do Telegram (canal nativo do #3440): é para onde `lib/channels/bot/credentials.ts` envia `sendMessage` e registra o webhook. Endpoint padrão fixo de propósito — instalação que não configura nada tem de funcionar —, com override por TELEGRAM_API_BASE_URL para a prova em tela.",
  },
  "www.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint das APIs do Google que a agenda usa (calendar/v3, oauth2/v4, userinfo). O projeto é do cliente; o domínio é do fornecedor.",
  },
  "oauth2.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint de token do OAuth do Google — o par de `accounts.google.com` no fluxo de autorização da agenda, e também do Google Ads (`lib/ad-platforms/google/token.ts`).",
  },
  "googleads.googleapis.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da Google Ads API, para onde `lib/ad-platforms/google/conversions.ts` reporta a venda de volta ao anúncio que trouxe o lead. Irmão de `graph.facebook.com` no eixo da Meta: é contrato do fornecedor, não escolha nossa — a conta de anúncios é do cliente, o domínio é do Google.",
  },
  "accounts.google.com": {
    categoria: "FORNECEDOR",
    motivo:
      "tela de consentimento do OAuth do Google: é para lá que o usuário é REDIRECIONADO para autorizar a agenda. Endereço do fornecedor por definição.",
  },
  "api.tiendanube.com": {
    categoria: "FORNECEDOR",
    motivo: "endpoint da API da Nuvemshop/Tiendanube (ordens e catálogo do e-commerce do cliente).",
  },
  "api.stripe.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint da API da Stripe (`lib/billing/providers/stripe.ts`): é por onde o DONO da instalação cobra as empresas dele, com a chave da conta Stripe DELE. É o destino do request; trocar pelo domínio do revendedor faria a cobrança não chegar a lugar nenhum.",
  },
  "api.asaas.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint de PRODUÇÃO da API do Asaas (`lib/billing/providers/asaas.ts`): Pix e boleto recorrentes com que o DONO da instalação cobra as empresas dele, com a chave da conta Asaas DELE. Destino do request, não marca.",
  },
  "api-sandbox.asaas.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint do SANDBOX do Asaas (`lib/billing/providers/asaas.ts`): a chave `$aact_hmlg_` do dono só funciona aqui, e é com ela que ele testa antes de publicar.",
  },
  "www.tiendanube.com": {
    categoria: "FORNECEDOR",
    motivo:
      "base de autorização do OAuth da Nuvemshop — para onde o lojista é mandado autorizar o aplicativo. Sem ela, a integração não conecta.",
  },
  "zernio.com": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint padrão do adapter do canal de mensagens, com override por ZERNIO_API_BASE_URL. Fixo de propósito: instalação que não configura nada tem de funcionar.",
  },
  "cloud.datafyapi.com.br": {
    categoria: "FORNECEDOR",
    motivo:
      "endpoint padrão do canal parceiro que espelha a Cloud API (recorte do #1130), com override por DATAFY_API_BASE_URL. É o destino das chamadas de envio e de validação do token — e o canal só existe numa instalação que o liga (DATAFY_ENABLED).",
  },

  "platform.openai.com": {
    categoria: "CONSOLE",
    motivo:
      "painel onde o usuário gera a PRÓPRIA chave da OpenAI. O endereço é do fornecedor e é a informação que a tela tem de dar — mandar para outro lugar seria pior.",
  },
  "console.anthropic.com": {
    categoria: "CONSOLE",
    motivo: "painel de chaves da Anthropic. Mesmo caso: é de onde a credencial do usuário sai.",
  },
  "elevenlabs.io": {
    categoria: "CONSOLE",
    motivo:
      "painel onde o usuário gera a PRÓPRIA chave do ElevenLabs (`ondePegarAChave` de PROVEDORES_DE_SERVICO em lib/ai/points/service-providers.ts). Endereço do fornecedor, não nosso.",
  },
  "console.typesafe.ai": {
    categoria: "CONSOLE",
    motivo:
      "painel onde o usuário gera a PRÓPRIA chave do Jev (`ondePegarAChave` de PROVEDORES_DE_DECISAO em lib/ai/points/providers.ts). Endereço do fornecedor, não nosso.",
  },
  "platform.deepseek.com": {
    categoria: "CONSOLE",
    motivo:
      "painel onde o usuário gera a PRÓPRIA chave da DeepSeek (`ondePegarAChave` em lib/ai/points/providers.ts). Endereço do fornecedor, não nosso.",
  },
  "cdn.deepseek.com": {
    categoria: "CONSOLE",
    motivo:
      "documento do fornecedor: é a política de privacidade da DeepSeek que `fonteDoPais` (lib/ai/points/providers.ts) cita como prova do país de processamento. A tela (`OndeOTextoEProcessado.tsx`) só monta o link com a URL deste catálogo — o produto NUNCA busca o host, quem abre é a pessoa que quer ler a fonte. Endereço do fornecedor, não nosso: trocar pelo domínio do revendedor faria o link não provar nada.",
  },
  "app.requesty.ai": {
    categoria: "CONSOLE",
    motivo:
      "painel onde o usuário gera a PRÓPRIA chave da Requesty (`ondePegarAChave` em lib/ai/points/providers.ts). Endereço do fornecedor, não nosso.",
  },
  "myaccount.google.com": {
    categoria: "CONSOLE",
    motivo:
      "page do Google onde a PESSOA revoga o acesso que deu ao app (`/permissions`). A política of privacidade (`app/legal/privacy/page.tsx`) tem de apontar para ela — o Google exige que o texto diga como revogar, e o endereço é dele, não nosso.",
  },
  "aistudio.google.com": {
    categoria: "CONSOLE",
    motivo: "Google AI Studio — onde o usuário cria a chave do Gemini.",
  },
  "allmylinks.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "agregador de bio-links: marca agregador sem fetch. Nunca chamado, nunca exibido.",
  },
  "partners.tiendanube.com": {
    categoria: "CONSOLE",
    motivo:
      "portal de parceiros da Nuvemshop, onde o operador registra o aplicativo e pega client id e secret. Endereço da plataforma, não nosso.",
  },

  "wa.me": {
    categoria: "AMOSTRA",
    motivo:
      "o encurtador de link do próprio WhatsApp, num exemplo de link GERADO pela tela de Conversões (issue #924): é o formato que quem opera vai colar no botão da landing page. Não é destino de chamada — o produto nunca fala com `wa.me`; quem abre o link é o visitante do site, no navegador dele. E não é marca nossa que um revendedor troque: o endereço é da Meta, e trocá-lo faria o link não abrir conversa nenhuma. Fica AMOSTRA porque chega à TELA, que é a razão de a régua exigir declaração em vez de silêncio.",
  },
  "meusistema.com": {
    categoria: "AMOSTRA",
    motivo:
      "placeholder do campo de URL do webhook de saída: mostra o FORMATO do que digitar. A doutrina já trata endereço de rede em tela como exemplo técnico (tests/unit/i18n-espanhol-cobre-a-tela.test.ts).",
  },
  "tusitio.com": {
    categoria: "AMOSTRA",
    motivo:
      "placeholder do campo de URL de redirecionamento do webhook: mesma natureza — amostra de formato, não destino que o produto busca.",
  },
  "mi-gateway.ejemplo.com": {
    categoria: "AMOSTRA",
    motivo:
      "placeholder do campo de base URL de gateway OpenAI-compatible na tela de provedores: amostra do formato aceito.",
  },
  "meet.jit.si": {
    categoria: "AMOSTRA",
    motivo:
      "a origem citada como EXEMPLO da URL da videochamada — na mensagem de erro do Zod de lib/env.ts (JITSI_SERVER_URL fora de http(s) desliga a feature), no comoLigar do catálogo de recursos opcionais e na tradução espanhola do mesmo texto. Não é destino de chamada: o produto nunca fala com `meet.jit.si`; quem chega lá é o operador e o contato, na aba que o link abre, pelo navegador deles — e o valor real é o do `.env` de cada instalação (em runtime, não queimado no build). Fica AMOSTRA porque chega à TELA, que é a razão de a régua exigir declaração em vez de silêncio.",
  },
  "000000000000-xxxxxxxx.apps.googleusercontent.com": {
    categoria: "AMOSTRA",
    motivo:
      "placeholder do campo de client id do Google: exibe o FORMATO do identificador (e o host que ele carrega) para quem vai criar a credencial no console.",
  },

  "meet.google.com": {
    categoria: "PLATAFORMA",
    motivo:
      "host do Google Meet aceito na validação do link de reunião (`meetVideoUrl`): é entrada que o produto CONFERE, não endereço que ele busca. Sem a linha, qualquer host passaria por link de reunião.",
  },

  "www.cnpd.pt": {
    categoria: "AUTORIDADE",
    motivo:
      "site oficial da Comissão Nacional de Proteção de Dados, a autoridade de controlo portuguesa (`autoridadeDeSupervisao` do perfil PT em lib/legal/country-profile.ts). Sai impresso no relatório de acesso do titular, alínea f) do art. 15.º, n.º 1 (#2354). O código nunca chama o host — quem o visita é o titular que vai reclamar —, e trocá-lo pelo domínio do revendedor mandaria a reclamação para quem é reclamado.",
  },
  "deskcomm.app": {
    categoria: "PROTOCOLO",
    motivo:
      "sufixo do iCalUID gravado no Google Calendar do cliente (lib/calendar/google/event.ts). Identificador de fio que reconhecemos meses depois — já congelado como PROTOCOLO pela catraca de marca.",
  },
  "api.whatsapp.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "substring comparada no HTML baixado para detectar botão de WhatsApp (`wa.me`, `api.whatsapp.com`, `whatsapp`) no raio-X do site; também marca agregador. Nunca chamada, nunca exibida.",
  },
  "automatizo.dev.br": {
    categoria: "RECONHECIMENTO",
    motivo:
      "assinatura de construtor detectada na amostra real da VPS (redirect de agendamento morto); URL final contendo o domínio vira `construtor-Automatizo`. Nunca chamada, nunca exibida.",
  },
  "beacons.ai": {
    categoria: "RECONHECIMENTO",
    motivo:
      "agregador de bio-links: marca agregador sem fetch. Nunca chamado, nunca exibido.",
  },
  "canva.site": {
    categoria: "RECONHECIMENTO",
    motivo:
      "assinatura de construtor (Canva): URL final contendo o domínio vira `construtor-Canva`. Nunca chamada, nunca exibida.",
  },
  "carrd.co": {
    categoria: "RECONHECIMENTO",
    motivo:
      "agregador de bio-links: marca agregador sem fetch. Nunca chamado, nunca exibido.",
  },
  "facebook.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "marca agregador e conta como link social no raio-X. Nunca chamada, nunca exibida (a tela mostra o rótulo traduzido).",
  },
  "fb.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "apelido curto do Facebook publicado em `socials`: o rótulo da rede na 1ª mensagem sai do host (`lib/prospecting/company-signals.ts`). Nunca chamado, nunca exibido como endereço — o prompt recebe `Facebook: <url>`.",
  },
  "google.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "substring `google.com/maps` comparada no HTML para detectar endereço/mapa no raio-X. Nunca chamada por causa desta regra, nunca exibida.",
  },
  "instagram.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "marca agregador e conta como link social no raio-X. Nunca chamada, nunca exibida (a tela mostra o rótulo traduzido).",
  },
  "linkbio.co": {
    categoria: "RECONHECIMENTO",
    motivo:
      "agregador de bio-links: marca agregador sem fetch. Nunca chamado, nunca exibido.",
  },
  "linkedin.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "rede social reconhecida pelo host no mapeador de links da prospecção (Spec 26, `DOMINIOS_DE_REDE`). Nunca chamada, nunca exibida: o endereço entra na aba Links, que mostra o rótulo traduzido.",
  },
  "sites.google.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "assinatura de construtor (Google Sites): URL final contendo o domínio vira `construtor-Google Sites`. Nunca chamada, nunca exibida.",
  },
  "static.parastorage.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "assinatura de HTML do Wix no raio-X. Nunca chamada, nunca exibida.",
  },
  "static.wixstatic.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "assinatura de HTML do Wix no raio-X. Nunca chamada, nunca exibida.",
  },
  "tiktok.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "rede social reconhecida pelo host em `socials` (planilha importada e links do site): vira o rótulo `TikTok` na 1ª mensagem. Nunca chamada, nunca exibida como endereço.",
  },
  "wordpress.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "assinatura de construtor (WordPress.com gratuito): URL final contendo o domínio vira o rótulo. Nunca chamada, nunca exibida.",
  },
  "youtube.com": {
    categoria: "RECONHECIMENTO",
    motivo:
      "rede social reconhecida pelo host em `socials` (planilha importada e links do site): vira o rótulo `YouTube` na 1ª mensagem. Nunca chamada, nunca exibida como endereço.",
  },
};

describe("third-party host ratchet in onboarding code", () => {
  const alvos = RAIZES_VARRIDAS.flatMap((root) =>
    filesVarridos(root, { comDesign: true, comTeste: false }),
  );

  const found = new Map<string, string[]>();
  for (const file of alvos) {
    for (const host of hostsInText(fs.readFileSync(path.join(ROOT, file), "utf8"))) {
      found.set(host, [...(found.get(host) ?? []), file]);
    }
  }

  it("the scan reaches the code that ships — otherwise the rest proves nothing", () => {
    expect(alvos.length).toBeGreaterThan(800);
    expect(alvos.filter((f) => f.endsWith(".tsx")).length).toBeGreaterThan(200);
    expect(alvos.filter((f) => /\.(test|spec)\.tsx?$/.test(f))).toEqual([]);
    expect(
      found.has("api.openai.com"),
      "canário: o extrator parou de achar o que sempre achou",
    ).toBe(true);
  });

  it("takes a third-party host in the format of #266 — the case that the old rule missed", () => {


    expect(
      hostsInText('headers: { "HTTP-Referer": "https://crm.do-contribuidor.com.br" }'),
    ).toEqual(["crm.do-contribuidor.com.br"]);
    expect(hostsInText('const BASE = "https://api.do-contribuidor.com.br/v1";')).toEqual([
      "api.do-contribuidor.com.br",
    ]);
    expect(hostsInText("const BASE = `https://api.do-contribuidor.com.br/v1`;")).toEqual([
      "api.do-contribuidor.com.br",
    ]);
  });

  it("takes NU host when it is the content of a string — not a dotted identifier", () => {
    expect(hostsInText('url.hostname === "meet.google.com"')).toEqual(["meet.google.com"]);
    expect(hostsInText('placeholder="000000000000-xxxxxxxx.apps.googleusercontent.com"')).toEqual([
      "000000000000-xxxxxxxx.apps.googleusercontent.com",
    ]);
    expect(hostsInText("logger.info(evento);")).toEqual([]);
    expect(hostsInText('audit("auth.organization_id", { org });')).toEqual([]);
    expect(hostsInText('emit("message.received", payload);')).toEqual([]);
    expect(hostsInText('localStorage.getItem("deskcomm.show_ai_citations")')).toEqual([]);
    expect(hostsInText('action: "onboarding.ai_configured",')).toEqual([]);
    expect(hostsInText('action: "ai.org_memory_published",')).toEqual([]);
    expect(hostsInText('action: "channel.ai_access_updated",')).toEqual([]);
    expect(hostsInText('action: "conversation.ai_paused",')).toEqual([]);
    expect(hostsInText('action: "lgpd.store_redact_received",')).toEqual([]);
    expect(hostsInText("`env.APP_NAME` cru")).toEqual([]);
  });

  it("host that does not resolve — loopback, IP, Docker service, sentinel — does not request line", () => {
    expect(hostsInText('const u = "http://localhost:3000/api";')).toEqual([]);
    expect(hostsInText('fetch("http://waha:3000/api");')).toEqual([]);
    expect(hostsInText('const s = "http://127.0.0.1:54321";')).toEqual([]);
    expect(hostsInText('const s = "https://10.0.0.5/x";')).toEqual([]);
    expect(hostsInText('const s = "https://169.254.169.254/latest/meta-data";')).toEqual([]);
    expect(hostsInText('const s = "http://.../";')).toEqual([]);
    expect(hostsInText('const s = "https://crm.exemplo.test";')).toEqual([]);
    expect(hostsInText('const s = "https://x.example.com/v1";')).toEqual([]);
  });

  it("does not count host in comment, and does not confuse the `//` of the URL with a comment", () => {
    expect(hostsInText("  // o endpoint é https://api.openai.com/v1")).toEqual([]);
    expect(hostsInText(" * https://api.openai.com/v1/docs")).toEqual([]);
    expect(hostsInText('const u = "https://api.openai.com/v1";')).toEqual(["api.openai.com"]);
  });

  it("no third party hosts outside the declared list", () => {
    const newValue = [...found.keys()].filter((h) => !(h in HOSTS_DECLARED));
    expect(
      newValue,
      "Host de terceiro hardcoded no código que embarca (a imagem que o cliente instala).\n" +
        "Se é endereço do fornecedor (o código FALA com ele) ou painel dele (o usuário busca a\n" +
        "credencial lá), declare em HOSTS_DECLARADOS com categoria e motivo. Se é amostra de\n" +
        "formato de campo, declare como AMOSTRA — ela chega à tela, então se declara em vez de\n" +
        "se ignorar. E se é o domínio de alguém — o seu, o de um contribuidor, o do cliente de\n" +
        "vocês, o de um serviço de teste —, tire do código: foi exatamente o #266.\n\n" +
        newValue
          .map((h) => {
            const where = found.get(h) ?? [];
            const list = where.slice(0, 4).join(", ") + (where.length > 4 ? ", …" : "");
            return `  ${h}  →  ${list}`;
          })
          .join("\n"),
    ).toEqual([]);
  });

  it("the list does not store hosts that left the code", () => {
    const obsoletos = Object.keys(HOSTS_DECLARED).filter((h) => !found.has(h));
    expect(
      obsoletos,
      "Estes hosts não aparecem mais no código que embarca — apague a linha de HOSTS_DECLARADOS:\n" +
        obsoletos.map((h) => `  ${h}`).join("\n"),
    ).toEqual([]);
  });

  it("every entry declares valid category and explains why", () => {
    const categories: CategoryOfHost[] = [
      "FORNECEDOR",
      "CONSOLE",
      "AMOSTRA",
      "PLATAFORMA",
      "PROTOCOLO",
      "AUTORIDADE",
      "RECONHECIMENTO",
    ];
    for (const [host, entry] of Object.entries(HOSTS_DECLARED)) {
      expect(categories, `${host}: categoria desconhecida`).toContain(entry.categoria);
      expect(
        entry.motivo.length,
        `${host}: motivo curto demais para servir de rastro`,
      ).toBeGreaterThan(40);
    }
  });

  it("only SUPPLIER can grow — the rest is a closed set", () => {
    const closed = Object.entries(HOSTS_DECLARED)
      .filter(([, entry]) => entry.categoria !== "FORNECEDOR")
      .map(([host]) => host)
      .sort();
    expect(
      closed,
      "Categoria fechada ganhou host novo. Se o código FALA com ele, é FORNECEDOR; se não, " +
        "o crescimento tem de ser uma decisão escrita aqui — não mais uma linha na lista.",
    ).toEqual([
      "000000000000-xxxxxxxx.apps.googleusercontent.com",
      "aistudio.google.com",


      "allmylinks.com",


      "api.whatsapp.com",


      "app.requesty.ai",


      "automatizo.dev.br",


      "beacons.ai",


      "canva.site",


      "carrd.co",
      "cdn.deepseek.com",


      "chatgpt.com",
      "console.anthropic.com",


      "console.typesafe.ai",
      "deskcomm.app",


      "elevenlabs.io",
      "facebook.com",
      "fb.com",
      "github.com",
      "google.com",
      "instagram.com",


      "linkbio.co",
      "linkedin.com",
      "loja.exemplo",
      "maps.google.com",
      "meet.google.com",
      "meet.jit.si",
      "meusistema.com",
      "mi-gateway.ejemplo.com",
      "myaccount.google.com",
      "partners.tiendanube.com",
      "platform.deepseek.com",
      "platform.openai.com",
      "s.whatsapp.net",


      "sites.google.com",


      "static.parastorage.com",


      "static.wixstatic.com",


      "tiktok.com",
      "tusitio.com",
      "wa.me",


      "wordpress.com",
      "www.cnpd.pt",


      "youtube.com",
    ]);
  });

  it("fixture filter and app/design border work", () => {
    const withTeste = filesVarridos("hooks", { comTeste: true });
    const withoutTeste = filesVarridos("hooks", { comTeste: false });
    expect(withoutTeste.length).toBeGreaterThan(0);
    expect(withTeste.length).toBeGreaterThan(withoutTeste.length);
    expect(withoutTeste.filter((f) => /\.(test|spec)\.tsx?$/.test(f))).toEqual([]);

    expect(
      filesVarridos("app", { comDesign: true }).some((f) => f.startsWith("app/design")),
    ).toBe(true);
    expect(filesVarridos("app").some((f) => f.startsWith("app/design"))).toBe(false);
  });
});
