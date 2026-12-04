import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { ALFABETO_DO_NOME_NO_STORAGE } from "@/lib/ai/skills/package";
import { TETO_NOME_DE_SESSAO_WAHA, nomeCurtoDaSessao, nomeDaSessaoNovo } from "@/lib/channels/nome-da-sessao";
import { randomId } from "@/lib/random-id";
import { nomeDaSessaoDeVoz } from "@/lib/wacalls/nome-da-sessao";

const ROOT = process.cwd();
const ORG = "20000000-0000-4000-8000-000000000001";
const VERSION = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const UUID_V_4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** RFC 9110 §5.1 — `field-name = token`. Outside this, the receiving HTTP rejects. */
const TOKEN_OF_HEADER = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

type Boundary = {
  id: string;

  terceiro: string;

  teto: number | null;

  forma: RegExp | null;

  fonte: string;

  lacuna?: string;

  medir: () => readonly string[];
};

const FRONTEIRAS: Boundary[] = [
  {
    id: "waha.nome-da-sessao",
    terceiro: "WAHA (devlikeapro/waha)",
    teto: TETO_NOME_DE_SESSAO_WAHA,
    forma: /^[a-zA-Z0-9_-]+$/,
    fonte:
      "lib/channels/nome-da-sessao.ts:27-34 — o @MaxLength(54) e o @Matches do DTO do WAHA; o mesmo 54 é o do teste de banco",
    medir: () => [nomeCurtoDaSessao(ORG), nomeDaSessaoNovo(ORG, VERSION)],
  },
  {
    id: "wacalls.nome-da-sessao",
    terceiro: "WaCalls (relay de voz)",
    teto: null,
    forma: null,
    fonte: "lib/wacalls/nome-da-sessao.ts — o upstream não publica limite de `name` nesta página",
    lacuna:
      "é o segundo gerador de nome de sessão do produto e vai para um terceiro diferente do WAHA. O que sai hoje é `org_` + uuid (40). Sem documento do WaCalls dizendo o teto, o teto não é inventado: fica medido aqui, pendente de número.",
    medir: () => [nomeDaSessaoDeVoz(ORG)],
  },
  {
    id: "storage.chave-de-objeto",
    terceiro: "Supabase Storage",
    teto: null,
    forma: ALFABETO_DO_NOME_NO_STORAGE,
    fonte:
      "https://supabase.com/docs/guides/storage/uploads/file-limits — seção «File name restrictions»",
    lacuna:
      "a mesma página documenta o alfabeto do nome de arquivo e não documenta teto de comprimento da chave. Forma entra no teste; número, não.",
    medir: () => [ORG, VERSION, "minha skill", "SKILL.md", "assets", "referencia.md", "externa-0123456789abcdef.jpg"],
  },
  {
    id: "api.idempotency-key",
    terceiro: "integrações de terceiro chamando a nossa API",
    teto: null,
    forma: UUID_V_4,
    fonte: "lib/extensions/http.ts:96 — `z.string().uuid()`, a forma que exigimos de quem chama",
    lacuna:
      "a chave entra na NOSSA API, não na deles: quem impõe a forma somos nós (UUID v4) e o terceiro não publica teto nenhum sobre ela.",
    medir: () => [randomId()],
  },
  {
    id: "webhook.cabecalhos-de-saida",
    terceiro: "receptor do webhook de saída (sistema do cliente)",
    teto: null,
    forma: TOKEN_OF_HEADER,
    fonte: "RFC 9110 §5.1 — `field-name = token`; o nome fora do token não vira cabeçalho válido",
    lacuna:
      "HTTP não impõe teto de comprimento de nome de campo — impõe sintaxe. O id de entrega que sai junto é uuid v5 (36) por construção, RFC 9562 §5.5.",
    medir: () => namesOfHeader(),
  },
  {
    id: "mensagens.external_id",
    terceiro: "WAHA / Meta (id da mensagem, deles para nós)",
    teto: null,
    forma: null,
    fonte: "supabase/baseline.sql — colunas `external_id`",
    lacuna:
      "identificador INBOUND: quem gera é o terceiro e ele não publica comprimento. O nosso dever aqui não é impor teto, é NÃO TRUNCAR — verificado no teste do schema logo abaixo.",
    medir: () => [],
  },
];

const IDS = new Set(FRONTEIRAS.map((f) => f.id));

const SOURCE_DO_WEBHOOK = readFileSync(
  join(ROOT, "lib", "automation", "actions", "call-webhook.ts"),
  "utf8",
);


function namesOfHeader(): string[] {
  const body = SOURCE_DO_WEBHOOK.match(/const CABECALHOS = \{([\s\S]*?)\} as const;/)?.[1];
  if (!body) throw new Error("bloco CABECALHOS não encontrado em call-webhook.ts");
  return [...body.matchAll(/^\s*\w+:\s*"([^"]+)"/gm)].map((m) => m[1] as string);
}

const DIRS_OF_CODE = ["app", "lib", "workers", "scripts", "hooks", "components"];
const IGNORED = new Set(["node_modules", ".next", "dist", "coverage", ".git"]);

function scan(dir: string, achados: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED.has(entry.name)) continue;
      scan(path, achados);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
      achados.push(path);
    }
  }
  return achados;
}

function pathsWith(pattern: RegExp, root = ROOT): string[] {
  return DIRS_OF_CODE.flatMap((d) => scan(join(root, d)))
    .filter((c) => pattern.test(readFileSync(c, "utf8")))
    .map((c) => c.slice(root.length + 1).replaceAll("\\", "/"));
}

const WEBSITES: { arquivo: string; fronteira: string; papel?: "gerador" | "validador" }[] = [

  { arquivo: "workers/lgpd-export-worker.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/lgpd/emitir-atestado.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "workers/media-persist-worker.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/agent-engine/agent/baixar-imagem-segura.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/ai/skills/install.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/ai/skills/package-files.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/products/[id]/fotos/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/message-templates/[id]/midias/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/products/[id]/ai-presentation/audio/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/cron/contact-avatars/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/channels/templates-midia.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/agent-engine/agent/inbound-turn.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/settings/sons/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/marca/logo/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/conversations/[id]/media/route.ts", fronteira: "storage.chave-de-objeto" },


  { arquivo: "app/api/v1/conversations/[id]/notes/media/route.ts", fronteira: "storage.chave-de-objeto" },

  { arquivo: "app/api/v1/leads/[id]/attachments/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/ai/knowledge/sources/upload/route.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "app/api/v1/ai/knowledge/sources/route.ts", fronteira: "storage.chave-de-objeto" },

  { arquivo: "lib/propostas/storage.ts", fronteira: "storage.chave-de-objeto" },
  { arquivo: "lib/catalogo/fotos-por-url.ts", fronteira: "storage.chave-de-objeto" },

  { arquivo: "app/onboarding/connect-whatsapp/_client.tsx", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "components/extensions/ExtensionsManager.tsx", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "components/modulos/ModulosManager.tsx", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "hooks/ai/useSkills.ts", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "hooks/contacts/useImportContacts.ts", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "hooks/contacts/useSyncPhoneContacts.ts", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "lib/api/client.ts", fronteira: "api.idempotency-key", papel: "gerador" },
  { arquivo: "lib/api/idempotency.ts", fronteira: "api.idempotency-key", papel: "validador" },
  { arquivo: "lib/extensions/http.ts", fronteira: "api.idempotency-key", papel: "validador" },
  { arquivo: "app/api/v1/agencia/clientes/route.ts", fronteira: "api.idempotency-key", papel: "validador" },
  { arquivo: "app/api/v1/admin/tenants/route.ts", fronteira: "api.idempotency-key", papel: "validador" },
  { arquivo: "app/api/v1/channel-sessions/route.ts", fronteira: "api.idempotency-key", papel: "validador" },
  { arquivo: "app/api/v1/lgpd/requests/[id]/approve/route.ts", fronteira: "api.idempotency-key", papel: "validador" },
  { arquivo: "app/api/v1/onboarding/whatsapp/session/route.ts", fronteira: "api.idempotency-key", papel: "validador" },
];

describe("every identifier that crosses the border fits what the third party accepts", () => {
  for (const f of FRONTEIRAS) {
    it(`${f.id} — ${f.terceiro}`, () => {
      const values = f.medir();
      if (f.teto === null && f.forma === null) {


        expect(f.lacuna, `${f.id}: lacuna sem motivo escrito`).toBeTruthy();
        expect((f.lacuna ?? "").length, `${f.id}: motivo curto demais`).toBeGreaterThan(60);
        expect(f.fonte).toBeTruthy();
        return;
      }
      expect(values.length, `${f.id}: nada medido`).toBeGreaterThan(0);
      for (const v of values) {
        if (f.teto !== null) {
          expect(v.length, `${f.id}: ${JSON.stringify(v)} tem ${v.length}, teto ${f.teto}`).toBeLessThanOrEqual(f.teto);
        }
        if (f.forma) {
          expect(v, `${f.id}: ${JSON.stringify(v)} fora da forma que o terceiro aceita`).toMatch(f.forma as RegExp);
        }
      }
    });
  }

  it("the WAHA ceiling is the SAME constant that the code uses, and is worth 54", () => {


    expect(TETO_NOME_DE_SESSAO_WAHA).toBe(54);
    expect(nomeDaSessaoNovo(ORG, VERSION)).toHaveLength(45);
    expect(nomeCurtoDaSessao(ORG)).toHaveLength(12);
  });

  it("bench test and screen test check the shape, by the same source", () => {


    const invariante = readFileSync(join(ROOT, "tests", "invariants", "pre-go-live-reservation.test.ts"), "utf8");
    expect(invariante).toContain("TETO_NOME_DE_SESSAO_WAHA");
    expect(invariante).toMatch(/waha_session_name\.length\)\.toBeLessThanOrEqual/);
    const and2And = readFileSync(join(ROOT, "tests", "e2e", "pre-go-live-whatsapp.spec.ts"), "utf8");
    expect(and2And).toContain("nomeDaSessaoCabeNoWaha");
  });

  it("the form of Storage comes from the third party's page, not from our slug", () => {
    const source = readFileSync(join(ROOT, "lib", "ai", "skills", "package.ts"), "utf8");
    expect(source).toContain("https://supabase.com/docs/guides/storage/uploads/file-limits");


    expect(ALFABETO_DO_NOME_NO_STORAGE.test("minha skill v2")).toBe(true);
    expect(ALFABETO_DO_NOME_NO_STORAGE.test("skill/fora")).toBe(false);


    expect(ALFABETO_DO_NOME_NO_STORAGE.test("skill sem acento")).toBe(true);
    expect(ALFABETO_DO_NOME_NO_STORAGE.test("skill acentuada çã")).toBe(false);
  });

  it("the idempotence key we generate is the way we validate", () => {
    expect(randomId()).toMatch(UUID_V_4);
    const source = readFileSync(join(ROOT, "lib", "extensions", "http.ts"), "utf8");
    expect(source).toContain("z.string().uuid()");
  });

  it("the headers that come out in the output webhook are HTTP token", () => {
    const names = namesOfHeader();
    expect(names.length).toBeGreaterThanOrEqual(5);
    expect(names.filter((n) => !TOKEN_OF_HEADER.test(n))).toEqual([]);


    expect(SOURCE_DO_WEBHOOK).toMatch(/const entrega = idDaEntrega\(/);
    expect(SOURCE_DO_WEBHOOK).toContain('const NAMESPACE_DA_ENTREGA = "ce410f0a-ca5e-4a06-89a0-bfe57222d74f"');
    expect("ce410f0a-ca5e-4a06-89a0-bfe57222d74f").toHaveLength(36);
  });

  it("we do not truncate the identifier that the third party sends us", () => {
    const sql = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    const columns = [...sql.matchAll(/"external_id"\s+"([^"]+)"/g)].map((m) => m[1] as string);
    expect(columns.length, "nenhuma coluna external_id no baseline?").toBeGreaterThanOrEqual(5);


    expect(columns.filter((t) => t !== "text")).toEqual([]);
  });
});

describe("no identifier no declared destination", () => {
  it("every entrance has a ceiling+fountain OR gap+fountain — never both, never neither", () => {
    for (const f of FRONTEIRAS) {
      const reason = f.lacuna ?? "";
      expect(f.fonte, `${f.id}: sem fonte`).toBeTruthy();
      if (f.teto !== null) {
        expect(reason, `${f.id}: tem teto e lacuna ao mesmo tempo`).toBe("");
        expect(typeof f.teto, `${f.id}: teto não é número`).toBe("number");
      } else {
        expect(reason.length, `${f.id}: lacuna sem motivo`).toBeGreaterThan(60);
      }
    }
  });

  it("the four candidates that #686 nominates are registered", () => {
    expect([...IDS]).toEqual(
      expect.arrayContaining([
        "waha.nome-da-sessao",
        "storage.chave-de-objeto",
        "api.idempotency-key",
        "mensagens.external_id",
        "webhook.cabecalhos-de-saida",
      ]),
    );
  });
});

describe("the scan is classy: new frontier site fails", () => {
  it.each(["app/api/novo/route.ts", "scripts/operacao.ts", "scripts/provas/nova.ts"])(
    "finds new upload in %s; Test bench is outside the production code",
    (file) => {
      const root = mkdtempSync(join(tmpdir(), "fronteiras-de-producao-"));
      try {
        for (const dir of [...DIRS_OF_CODE, "tests/provas"]) mkdirSync(join(root, dir), { recursive: true });
        mkdirSync(join(root, file, ".."), { recursive: true });
        writeFileSync(join(root, file), "armazenamento.upload('chave', bytes);\n");
        writeFileSync(join(root, "tests/provas/bancada.ts"), "armazenamento.upload('fixture', bytes);\n");


        expect(pathsWith(/\.upload\(/, root)).toEqual([file]);
        expect(WEBSITES.some((s) => s.arquivo === file)).toBe(false);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("all `.upload(` of production code is registered, and on the right boundary", () => {
    const achados = pathsWith(/\.upload\(/);
    const registered = WEBSITES.filter((s) => s.fronteira === "storage.chave-de-objeto").map((s) => s.arquivo);
    expect(achados.sort()).toEqual([...registered].sort());
  });

  it("every point that sends or reads the idempotency key is registered", () => {


    const achados = pathsWith(/['"]Idempotency-Key['"]/);
    const registered = WEBSITES.filter((s) => s.fronteira === "api.idempotency-key").map((s) => s.arquivo);
    expect(achados.sort()).toEqual([...registered].sort());
  });

  it("whoever generates the key generates a UUID — literal does not deduplicate anything, deletes everything", () => {
    const geradores = WEBSITES.filter((s) => s.papel === "gerador");
    expect(geradores.length).toBeGreaterThanOrEqual(5);
    for (const { arquivo: file } of geradores) {
      const source = readFileSync(join(ROOT, file), "utf8");
      expect(source, `${file}: gerador sem fonte de uuid`).toMatch(/random(Id|UUID)\(/);
      for (const [, expr] of source.matchAll(/['"]Idempotency-Key['"]:\s*([^,\n}]+)/g)) {
        const v = (expr as string).trim();
        const isUuid = /random(Id|UUID)\(/.test(v);
        const isVariable = /^[A-Za-z_$][\w$.]*(\s*\?\?=.*)?$/.test(v);
        expect(isUuid || isVariable, `${file}: chave literal ou forma desconhecida → ${JSON.stringify(v)}`).toBe(
          true,
        );
      }
    }
  });

  it("every registered website points to a border that exists", () => {
    expect(WEBSITES.length).toBeGreaterThanOrEqual(15);
    expect(WEBSITES.filter((s) => !IDS.has(s.fronteira))).toEqual([]);
  });
});
