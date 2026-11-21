/** De onde um script de seed/sonda lê as credenciais do Supabase. */
import fs from "node:fs";
import path from "node:path";

export interface CredenciaisSupabase {
  url: string;
  serviceRole: string;
  /** anon key — alguns seeds fazem signIn como usuário comum (ex.: enroll TOTP). */
  anonKey: string;
  /** base do app, para links gerados pelo seed. */
  appUrl: string;
  /** Conexão DIRETA ao Postgres, para os seeds que abrem `pg.Pool` (13 deles). */
  dbUrl: string;
  /** de onde os valores vieram — vai ao log, para o operador não adivinhar. */
  origem: "ambiente" | "arquivo";
}

function lerArquivo(arquivo: string): Record<string, string> {
  const caminho = path.join(process.cwd(), arquivo);
  if (!fs.existsSync(caminho)) return {};
  const env: Record<string, string> = {};
  for (const linha of fs.readFileSync(caminho, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(linha);
    if (m) env[m[1]!] = (m[2] ?? "").replace(/^"(.*)"$/, "$1").trim();
  }
  return env;
}

/** Resolve URL + service role. `process.env` primeiro; `.env.local` depois. */
export function credenciaisSupabaseDeTeste(): CredenciaisSupabase {
  const doAmbiente = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  };
  if (doAmbiente.url !== "" && doAmbiente.serviceRole !== "") {
    return {
      ...doAmbiente,
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
      // Cai no arquivo antes de desistir: quem exporta URL + service role no
      // ambiente (o CI faz isso) não necessariamente exporta a conexão direta …
      dbUrl: process.env.SUPABASE_DB_URL ?? lerArquivo(".env.local").SUPABASE_DB_URL ?? "",
      origem: "ambiente",
    };
  }

  const arquivo = lerArquivo(".env.local");
  const url = arquivo.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceRole = arquivo.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (url === "" || serviceRole === "") {
    throw new Error(
      "Sem credenciais do Supabase: defina NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY " +
        "no ambiente (ex.: `set -a; . ./.env.e2e; set +a`) ou no .env.local.",
    );
  }
  return {
    url,
    serviceRole,
    anonKey: arquivo.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    appUrl: arquivo.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    dbUrl: arquivo.SUPABASE_DB_URL ?? "",
    origem: "arquivo",
  };
}

/** O host de um destino, sem a senha — `dbUrl` carrega credencial e não vai a log. */
function hostDe(alvo: string): string {
  if (alvo === "") return "(vazio)";
  try {
    const u = new URL(alvo);
    return u.port === "" ? u.hostname : `${u.hostname}:${u.port}`;
  } catch {
    return "(ilegível)";
  }
}

/** Um destino é local quando o HOSTNAME é loopback, comparado por inteiro: */
export function destinoEhLocal(alvo: string): boolean {
  if (alvo === "") return true;
  let hostname: string;
  try {
    hostname = new URL(alvo).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === "localhost" || hostname === "[::1]" || ehIpv4DeLoopback(hostname);
}

/** `127.x.y.z` como IP LITERAL: quatro octetos decimais, cada um de 0 a 255. */
function ehIpv4DeLoopback(hostname: string): boolean {
  const octetos = hostname.split(".");
  return (
    octetos.length === 4 &&
    octetos[0] === "127" &&
    octetos.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)
  );
}

/** Diz em voz alta contra QUAL banco o script vai escrever. */
export function anunciarDestino(script: string, c: CredenciaisSupabase): void {
  const apiLocal = destinoEhLocal(c.url);
  const bancoLocal = destinoEhLocal(c.dbUrl);

  // Formato preservado no caso são-todos-locais: é o que o operador já conhece e
  // o que a prova dos 16 seeds registrou no handoff.
  if (apiLocal && bancoLocal) {
    console.info(`[${script}] escrevendo em LOCAL: ${c.url} (origem: ${c.origem})`);
    return;
  }
  if (!apiLocal && !bancoLocal) {
    console.warn(`[${script}] escrevendo em ⚠️  REMOTO: ${c.url} (origem: ${c.origem})`);
    return;
  }
  console.warn(
    `[${script}] ⚠️  DESTINO MISTO — a API vai para ${apiLocal ? "LOCAL" : "REMOTO"} ` +
      `(${c.url}) e o Postgres para ${bancoLocal ? "LOCAL" : "REMOTO"} (${hostDe(c.dbUrl)}). ` +
      `Quem abre pg.Pool escreve no SEGUNDO. (origem: ${c.origem})`,
  );
}

/**
 * O ambiente efetivo para um script de teste/sonda: `process.env` por cima do
 * `.env.local`.
 */
export function carregarEnvLocal(): Record<string, string> {
  const doArquivo = lerArquivo(".env.local");
  for (const [k, v] of Object.entries(doArquivo)) {
    if (process.env[k] === undefined || process.env[k] === "") process.env[k] = v;
  }
  // `process.env` por cima: o que o shell definiu manda, o arquivo completa.
  const efetivo: Record<string, string> = { ...doArquivo };
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string" && v !== "") efetivo[k] = v;
  }
  return efetivo;
}
