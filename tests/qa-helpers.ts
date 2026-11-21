
import type { Locator, Page } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export const PORT = process.env.E2E_PORT ?? "3020";
export const BASE = `http://localhost:${PORT}`;
export const EVIDENCE = path.join(process.cwd(), "evidence");
export const CREDS = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
);

export const CARD_ATTR = process.env.CARD_ATTR ?? "data-rfd-draggable-id";

/** TOTP RFC-6238 — só o admin tem MFA forçado; manager e viewer entram direto. */
function totp(secretBase32: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secretBase32.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(c);
    if (idx >= 0) bits += idx.toString(2).padStart(5, "0");
  }
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(Date.now() / 1000 / 30), 4);
  const hmac = crypto.createHmac("sha1", bytes).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  return ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

/** Login pela tela, como um usuário: digita, clica, e resolve MFA quando pedida. */
export async function login(page: Page, role: string): Promise<void> {
  await loginAs(page, {
    email: CREDS.users[role].email,
    password: CREDS.password,
    totpSecret: CREDS.admin_totp?.secret,
    rotulo: role,
  });
}

export async function loginAs(
  page: Page,
  cred: { email: string; password: string; totpSecret?: string; rotulo?: string },
): Promise<void> {
  await page.goto(`${BASE}/login`);
  await page.locator("#email").fill(cred.email);
  await page.locator("#password").fill(cred.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();

  await page.waitForURL(/\/app\/|\/login\/mfa/, { timeout: 30_000 });
  const otp = page.locator('input[inputmode="numeric"], #code, input[name="code"]').first();
  if (/\/login\/mfa/.test(page.url())) {
    if (!cred.totpSecret) {
      throw new Error(`[login] ${cred.email} caiu na tela de MFA e não recebi segredo TOTP`);
    }
    await otp.waitFor({ state: "visible", timeout: 20_000 });
    // Campo de OTP por slots: digitar tecla a tecla; `fill` não dispara os
    // handlers e o botão fica desabilitado. O form auto-submete no 6º dígito.
    await otp.click();
    await page.keyboard.type(totp(cred.totpSecret), { delay: 80 });
    const verify = page.getByRole("button", { name: /verificar|confirmar|entrar/i }).first();
    if (
      (await verify.isVisible().catch(() => false)) &&
      (await verify.isEnabled().catch(() => false))
    ) {
      await verify.click().catch(() => null);
    }
    await page.waitForURL(/\/app\//, { timeout: 20_000 });
  }
  console.info(`[login] entrou como ${cred.email}${cred.rotulo ? ` (${cred.rotulo})` : ""} → ${page.url()}`);
}

/** Navega até o board de demonstração — só por clique, como um usuário. */
export async function gotoBoard(page: Page): Promise<void> {
  // "Kanban" saiu da interface — o item virou "Funis" (a mesma URL).
  await page.getByRole("link", { name: "Pipelines", exact: true }).click();
  await page.waitForURL(/\/app\/kanban/, { timeout: 20_000 });
  await page.getByText(/CRM Vivo — Clínica/i).first().click();
  await page.waitForURL(/\/app\/pipelines\//, { timeout: 20_000 });
  if (!page.url().includes(CREDS.crm_vivo.pipeline_id)) {
    throw new Error(`clique levou a ${page.url()}, não ao pipeline do seed`);
  }
  await page.waitForLoadState("networkidle").catch(() => null);
  // `networkidle` não basta: o board hidrata e monta os cards depois. Esperar o
  // primeiro card é determinístico — sleep fixo aqui vira teste intermitente.
  await page
    .locator(`[${CARD_ATTR}]`)
    .first()
    .waitFor({ state: "visible", timeout: 20_000 });
  const n = await page.locator(`[${CARD_ATTR}]`).count();
  console.info(`[nav] board por clique → ${page.url()} (${n} cards)`);
}

export function escolherAlvo<T>(
  candidatos: T[],
  chave: (item: T) => string,
  contexto: string,
): T {
  if (candidatos.length === 0) {
    throw new Error(
      `[alvo] nenhum candidato para "${contexto}" — sem alvo não há medição, e um critério ` +
        `pulado em silêncio deixa o veredito de pé sem nada ter sido disparado`,
    );
  }
  const ordenados = [...candidatos].sort((a, b) => chave(a).localeCompare(chave(b)));
  const escolhido = ordenados[0]!;
  console.info(
    `[alvo] "${contexto}": escolhi ${chave(escolhido).slice(0, 8)} entre ${candidatos.length} candidato(s), por ordem determinística`,
  );
  return escolhido;
}

/** O card do board: o container arrastável, ancestral do título. */
export async function cardLocator(
  page: Page,
  title: string | RegExp,
): Promise<{ card: Locator; box: { width: number; height: number } }> {
  const card = page.locator(`[${CARD_ATTR}]`).filter({ hasText: title }).first();
  if ((await card.count()) === 0) {
    // A falha se autodiagnostica: lista os cards que existem de fato.
    const presentes = await page.locator(`[${CARD_ATTR}]`).allTextContents();
    throw new Error(
      `[evidencia] nenhum card [${CARD_ATTR}] casa com "${String(title)}".\n` +
        `Cards presentes (${presentes.length}):\n` +
        presentes.map((t) => `  - ${t.replace(/\s+/g, " ").slice(0, 70)}`).join("\n"),
    );
  }
  const box = await card.boundingBox();
  if (!box) throw new Error(`[evidencia] card "${String(title)}" sem boundingBox (invisível?)`);
  if (box.width < 200 || box.height < 80) {
    throw new Error(
      `[evidencia] recorte de ${Math.round(box.width)}x${Math.round(box.height)}px ` +
        `para "${String(title)}" — card não tem esse tamanho; o locator pegou um nó interno`,
    );
  }
  return { card, box };
}

const EVIDENCIA_HISTORICA = new Set([
  "wave-0-board-antes.png",
  "wave-0-board-antes-full.png",
  "wave-0-card-antes.png",
  "wave-0-card-titulo-longo-antes.png",
  "wave-0-navegacao.png",
  "wave-2-antes-depois.png",
  "wave4-13-antes.png",
]);

function guardaEvidencia(file: string): void {
  const alvo = path.join(EVIDENCE, file);

  if (EVIDENCIA_HISTORICA.has(file) && fs.existsSync(alvo)) {
    if (process.env.FORCE === "1") {
      console.info(`[evidencia] FORCE=1 — sobrescrevendo evidência HISTÓRICA ${file}`);
      return;
    }
    throw new Error(
      `[evidencia] RECUSADO sobrescrever "${file}": é evidência HISTÓRICA — o código que ` +
        `produziu aquele estado não existe mais, então este arquivo é a única cópia e não ` +
        `pode ser regenerado.\n` +
        `Se você realmente quer perder o "antes", rode com FORCE=1.`,
    );
  }

  if (!fs.existsSync(alvo)) return;
  const rel = path.posix.join("evidence", file);
  const rastreada =
    execFileSync("git", ["ls-files", rel], { cwd: process.cwd(), encoding: "utf8" }).trim()
      .length > 0;
  if (!rastreada) return;

  // Versionada e reproduzível: passa, mas o log nomeia a troca. Sem isto, a
  // prova que sustenta um documento mudaria sem ninguém ler uma linha a respeito.
  const antes = crypto.createHash("sha1").update(fs.readFileSync(alvo)).digest("hex").slice(0, 12);
  console.info(
    `[evidencia] ⚠ "${file}" está VERSIONADA e vai ser regenerada. sha1 anterior=${antes}. ` +
      `Se a troca não era intencional: git checkout -- ${rel}`,
  );
}

let sufixoCasoConstruido = "";
export function casoConstruido(motivo: string): void {
  sufixoCasoConstruido = "-CASO-CONSTRUIDO";
  console.info(`[evidencia] caso CONSTRUÍDO nesta execução: ${motivo}`);
  console.info("[evidencia] as capturas sairão marcadas com -CASO-CONSTRUIDO");
}

/** Screenshot do card inteiro, com o retângulo validado antes de gravar. */
export async function shotCard(
  page: Page,
  title: string | RegExp,
  arquivo: string,
): Promise<void> {
  const file = arquivo.replace(/\.png$/, `${sufixoCasoConstruido}.png`);
  guardaEvidencia(file);
  const { card, box } = await cardLocator(page, title);
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: path.join(EVIDENCE, file) });
  console.info(
    `[evidencia] evidence/${file} — ${Math.round(box.width)}x${Math.round(box.height)}px (card inteiro)`,
  );
}

export async function shotPage(page: Page, arquivo: string, fullPage = true): Promise<void> {
  const file = arquivo.replace(/\.png$/, `${sufixoCasoConstruido}.png`);
  guardaEvidencia(file);
  await page.screenshot({ path: path.join(EVIDENCE, file), fullPage });
  console.info(`[evidencia] evidence/${file}`);
}

export type EstadoCriterio = "PASS" | "FALHA" | "INCONCLUSIVO" | "BLOQUEADO" | "AUSENTE";

export function criarPlacar(nome: string, esperados: string[]) {
  const vistos = new Map<string, EstadoCriterio>();
  const linhas: { n: string; titulo: string; estado: EstadoCriterio; detalhe: string }[] = [];

  console.info(`[placar ${nome}] ${esperados.length} critérios prometidos: ${esperados.join(", ")}`);

  function record(
    n: string,
    titulo: string,
    ok: boolean,
    detalhe: string,
    estado?: EstadoCriterio,
  ): void {
    const e: EstadoCriterio = estado ?? (ok ? "PASS" : "FALHA");
    if (!esperados.includes(n)) {
      throw new Error(
        `[placar] critério "${n}" foi registrado sem estar na lista declarada. ` +
          `A lista é o contrato do placar: critério fora dela não é cobrado se sumir.`,
      );
    }
    vistos.set(n, e);
    linhas.push({ n, titulo, estado: e, detalhe });
    console.info(`${e.padEnd(9)} [${n}] ${titulo} — ${detalhe}`);
  }

  function fechar(): number {
    for (const n of esperados) {
      if (vistos.has(n)) continue;
      linhas.push({
        n,
        titulo: "(declarado e nunca avaliado)",
        estado: "AUSENTE",
        detalhe:
          "este critério estava na lista e nenhum caminho do aparato chegou a ele — " +
          "falha do INSTRUMENTO, não do produto",
      });
    }
    const conta = (e: EstadoCriterio) => linhas.filter((l) => l.estado === e).length;
    const ausentes = conta("AUSENTE");
    const inconclusivos = conta("INCONCLUSIVO");
    console.info(
      `\n=== ${nome}: ${conta("PASS")} verdes · ${conta("FALHA")} vermelhos · ` +
        `${conta("BLOQUEADO")} bloqueados` +
        `${inconclusivos > 0 ? ` · ${inconclusivos} INCONCLUSIVOS` : ""}` +
        `${ausentes > 0 ? ` · ${ausentes} AUSENTES` : ""} ===`,
    );
    for (const l of linhas.filter((x) => x.estado !== "PASS")) {
      console.info(`  ${l.estado} [${l.n}] ${l.titulo}: ${l.detalhe}`);
    }
    const agora = dependenciasDoCarimbo.length > 0 ? sujidadeAtual(dependenciasDoCarimbo) : "";
    if (agora !== arvoreSuja) {
      console.info(
        `  MUDOU DURANTE A EXECUÇÃO: as dependências declaradas estavam "${arvoreSuja || "limpas"}" ` +
          `no início e "${agora || "limpas"}" no fim. O código medido não é um código só — este ` +
          `resultado não descreve nenhuma versão.`,
      );
    }
    if (arvoreSuja !== "") {
      console.info(
        `  SEM VEREDITO: a árvore estava suja nas dependências declaradas (${arvoreSuja}). ` +
          `Os estados acima descrevem uma execução, não um veredito — o código medido não é o ` +
          `código do commit, e comparar esta saída com outra rodada compara coisas diferentes.`,
      );
    }
    return conta("FALHA") + ausentes + inconclusivos + (arvoreSuja === "" && agora === arvoreSuja ? 0 : 1);
  }

  return { record, fechar };
}

let arvoreSuja = "";
/** As dependências declaradas, guardadas para a RELEITURA no fim da execução. */
let dependenciasDoCarimbo: string[] = [];

/** O conjunto fixo, enumerável à mão enquanto couber numa linha. */
const INFRAESTRUTURA_COMPARTILHADA = ["tests/qa-helpers.ts"];

/** `git status` das dependências, para comparar início e fim. */
function sujidadeAtual(deps: string[]): string {
  try {
    const out = execFileSync("git", ["status", "--porcelain", "--", ...deps], {
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);
    return out.join(" · ");
  } catch {
    return "";
  }
}

function arquivosVarridos(dir: string): string[] {
  return fs.readdirSync(dir).filter((x) => x.endsWith(".ts") && x !== "qa-helpers.ts");
}

/** Sondas que inserem em `crm_lead_activities` sem passar pelo desfazer. */
function sondasQueSujamORelogio(): string[] {
  const dir = path.join(process.cwd(), "tests");
  const fora: string[] = [];
  let comInsert = 0;
  for (const f of arquivosVarridos(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    const insere = /from\("crm_lead_activities"\)[\s\S]{0,40}\.insert\(/.test(src);
    if (insere) comInsert++;
    const devolve = src.includes("atividadeDeTeste") || /last_activity_at[\s\S]{0,200}\.update\(|\.update\([\s\S]{0,200}last_activity_at/.test(src);
    if (insere && !devolve) fora.push(f);
  }
  // Mesmo controle positivo: se NENHUMA sonda insere atividade, o regex quebrou.
  if (comInsert === 0) {
    console.info(
      "[carimbo] ⚠ o detector de dívida de limpeza NÃO ACHOU NENHUMA sonda que insira atividade — " +
        "o padrão está errado, e o resultado dele não significa nada",
    );
  }
  return fora;
}

/** Arquivos de `tests/` importados por 2+ aparatos e ausentes do conjunto. */
function compartilhadosNaoDeclarados(): string[] {
  const dir = path.join(process.cwd(), "tests");
  const usos = new Map<string, number>();
  for (const f of arquivosVarridos(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/from "\.\/([a-z0-9-]+)"/g)) {
      const alvo = `tests/${m[1]}.ts`;
      if (alvo === `tests/${f}`) continue;
      usos.set(alvo, (usos.get(alvo) ?? 0) + 1);
    }
  }
  return [...usos.entries()]
    .filter(([alvo, n]) => n >= 2 && !INFRAESTRUTURA_COMPARTILHADA.includes(alvo))
    .map(([alvo]) => alvo);
}

export async function atividadeDeTeste(
  admin: SupabaseClient,
  leadId: string,
  campos: Record<string, unknown>,
): Promise<{ desfazer: () => Promise<void> }> {
  const { data: antes } = await admin
    .from("crm_leads")
    .select("last_activity_at")
    .eq("id", leadId)
    .single();
  const relogio = (antes as { last_activity_at: string | null } | null)?.last_activity_at ?? null;
  const { error } = await admin
    .from("crm_lead_activities")
    .insert({ lead_id: leadId, ...campos } as never);
  if (error) throw new Error(`[atividadeDeTeste] ${error.message}`);
  return {
    desfazer: async () => {
      await admin
        .from("crm_lead_activities")
        .delete()
        .match({ lead_id: leadId, reason: String(campos.reason ?? "") });
      await admin.from("crm_leads").update({ last_activity_at: relogio } as never).eq("id", leadId);
    },
  };
}

export function carimbar(dependencias: string[]): string {
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

  const inexistentes = dependencias.filter((d) => !fs.existsSync(path.join(process.cwd(), d)));
  if (inexistentes.length > 0) {
    throw new Error(
      `[carimbo] dependência declarada que NÃO EXISTE: ${inexistentes.join(", ")}.\n` +
        `git status sobre caminho inexistente devolve vazio, então isto passaria por "limpo" — ` +
        `e a prova diria depender de um arquivo que não está mais lá. Atualize a lista.`,
    );
  }
  const todas = [...new Set([...INFRAESTRUTURA_COMPARTILHADA, ...dependencias])];
  const semDesfazer = sondasQueSujamORelogio();
  if (semDesfazer.length > 0) {
    console.info(
      `[carimbo] DÍVIDA DE LIMPEZA: ${semDesfazer.length} sonda(s) inserem atividade e NÃO ` +
        `devolvem last_activity_at — apagam a linha e deixam o negócio parecendo mais ativo do ` +
        `que está: ${semDesfazer.join(", ")}`,
    );
  }
  for (const novo of compartilhadosNaoDeclarados()) {
    console.info(
      `[carimbo] ⚠ INFRAESTRUTURA COMPARTILHADA NÃO DECLARADA: "${novo}" é importado por 2+ ` +
        `aparatos e não está em INFRAESTRUTURA_COMPARTILHADA. Enquanto não entrar, uma mudança ` +
        `nele muda o que vários aparatos medem sem que o carimbo veja.`,
    );
  }
  const sujos = execFileSync("git", ["status", "--porcelain", "--", ...todas], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);

  console.info(`[carimbo] HEAD=${head}`);
  console.info(`[carimbo] dependências declaradas: ${todas.join(", ")}`);
  arvoreSuja = sujos.length > 0 ? sujos.join(" · ") : "";
  dependenciasDoCarimbo = todas;
  if (sujos.length === 0) {
    console.info("[carimbo] todas limpas — o veredito vale para este commit");
    return "";
  }
  console.info(
    `[carimbo] ⚠ ÁRVORE SUJA em ${sujos.length} arquivo(s) das dependências — ` +
      `este resultado NÃO é veredito (as ${sujos.length} linhas seguintes são a lista COMPLETA):`,
  );
  for (const l of sujos) console.info(`[carimbo]   ${l}`);
  return "-ARVORE-SUJA";
}

export async function mensagemDeSonda(
  admin: SupabaseClient,
  m: {
    organizationId: string;
    conversationId: string;
    contactId?: string;
    channelSessionId?: string;
    /** `inbound` conta como não-lida na conversa, igual ao produto. */
    direction: "inbound" | "outbound";
    body: string;
    /** Para a marca não ser cortada, ponha-a no COMEÇO do corpo. */
    preview?: string;
  },
): Promise<{ id: string; apaga: () => Promise<void> }> {
  const agora = new Date().toISOString();

  const { data, error } = await admin
    .from("messages")
    .insert({
      organization_id: m.organizationId,
      conversation_id: m.conversationId,
      contact_id: m.contactId ?? null,
      channel_session_id: m.channelSessionId ?? null,
      direction: m.direction,
      type: "text",
      body: m.body,
      status: m.direction === "inbound" ? "delivered" : "sent",
      sent_at: agora,
    })
    .select("id")
    .maybeSingle();
  if (error || !data) throw new Error(`mensagemDeSonda: insert falhou — ${error?.message ?? "sem linha"}`);

  // O MESMO escritor que o ingest usa. Falha aqui ESTOURA: uma sonda que segue
  // com a conversa não-carimbada mede o estado errado e chama isso de produto.
  const { error: erroRpc } = await admin.rpc("fn_mark_conversation_message", {
    p_conv: m.conversationId,
    p_direction: m.direction,
    p_preview: m.preview ?? m.body,
    p_at: agora,
  });
  if (erroRpc) throw new Error(`mensagemDeSonda: fn_mark_conversation_message falhou — ${erroRpc.message}`);

  const id = data.id;
  return {
    id,
    apaga: () => apagaExatamenteUm(admin, "messages", id),
  };
}

export async function apagaExatamenteUm(
  admin: SupabaseClient,
  tabela: string,
  id: string,
): Promise<void> {
  const { data, error } = await admin.from(tabela).delete().eq("id", id).select("id");
  if (error) throw new Error(`apagaExatamenteUm(${tabela}, ${id}): ${error.message}`);
  if ((data ?? []).length !== 1)
    throw new Error(`apagaExatamenteUm(${tabela}, ${id}): apagou ${(data ?? []).length} linhas, esperava 1`);
}
