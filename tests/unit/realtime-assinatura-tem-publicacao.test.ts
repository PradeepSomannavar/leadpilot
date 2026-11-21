import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

const DIVIDA_CONHECIDA: Record<string, string> = {
  channel_sessions: "assinada por hooks de canal; entrou antes deste gate",
  contacts: "assinada pela ficha do contato; entrou antes deste gate",
  crm_pipelines: "assinada pela tela de funis; entrou antes deste gate",
  system_update_runs: "assinada pela tela de atualização; entrou antes deste gate",
  system_version: "assinada pela tela de atualização; entrou antes deste gate",
};

const SEM_CONSUMIDOR_CONHECIDO: Record<string, string> = {
  ai_agents: "a tela de agentes lê por PostgREST; nenhum canal abre nela",
  crm_lead_risk_states: "o risco é lido junto do negócio; nenhum canal assina",
  crm_lead_reactivations: "a proposta de reativação é lida pela tela; nenhum canal assina",
};

function publicacaoDe(sql: string): Set<string> {
  const dentro = new Set<string>();

  const eventos: { idx: number; lote?: string; op?: string; tabela?: string }[] = [];
  for (const m of sql.matchAll(/foreach\s+t\s+in\s+array\s+array\[(.*?)\]([\s\S]*?)end loop/gs)) {
    if (!/alter publication supabase_realtime add table/i.test(m[2]!)) continue;
    eventos.push({ idx: m.index ?? 0, lote: m[1]! });
  }
  for (const m of sql.matchAll(
    /alter publication supabase_realtime (add|drop) table public\.(\w+)/g,
  ))
    eventos.push({ idx: m.index ?? 0, op: m[1]!, tabela: m[2]! });
  eventos.sort((a, b) => a.idx - b.idx);

  for (const e of eventos) {
    if (e.lote !== undefined) {
      // `alter publication ... add table` dentro do laço é montado por `format()`,
      // então o nome da tabela só existe no literal do array.
      for (const t of e.lote.matchAll(/'([a-z_]+)'/g)) dentro.add(t[1]!);
    } else if (e.op === "drop") {
      dentro.delete(e.tabela!);
    } else {
      dentro.add(e.tabela!);
    }
  }
  return dentro;
}

function publicacaoDoBaseline(): Set<string> {
  return publicacaoDe(readFileSync(path.join(RAIZ, "supabase/baseline.sql"), "utf8"));
}

function assinadasNoCodigo(): Map<string, string[]> {
  const achadas = new Map<string, string[]>();
  const varrer = (dir: string) => {
    for (const entrada of readdirSync(dir)) {
      if (entrada === "node_modules" || entrada.startsWith(".")) continue;
      const completo = path.join(dir, entrada);
      if (statSync(completo).isDirectory()) varrer(completo);
      else if (/\.tsx?$/.test(entrada)) {
        // Mock de teste não assina nada: `useRealtimeChannel` é mockado em vários
        // `.test.tsx` com um `table:` de mentira, e contá-lo mediria o mock.
        if (/\.(test|spec)\.tsx?$/.test(entrada)) continue;
        const fonte = readFileSync(completo, "utf8");
        if (!/postgres_changes|postgresChanges|useRealtimeChannel/.test(fonte)) continue;
        for (const m of fonte.matchAll(/table:\s*"([a-z_]+)"/g)) {
          const rel = path.relative(RAIZ, completo);
          achadas.set(m[1]!, [...(achadas.get(m[1]!) ?? []), rel]);
        }
      }
    }
  };
  for (const raiz of ["hooks", "components", "app", "lib"]) varrer(path.join(RAIZ, raiz));
  return achadas;
}

describe("realtime: assinatura sem publicação nunca recebe evento", () => {
  const publicacao = publicacaoDoBaseline();
  const assinadas = assinadasNoCodigo();

  it("a varredura enxerga as duas pontas (senão o verde não vale)", () => {
    // Controle de instrumento: se o baseline mudar de forma ou o padrão de
    // assinatura mudar, um dos dois vira zero e o gate passaria a aprovar tudo.
    expect(publicacao.size, "publicação vazia: o extrator do baseline quebrou").toBeGreaterThan(5);
    expect(assinadas.size, "nenhuma assinatura achada: o extrator do código quebrou").toBeGreaterThan(3);
  });

  it("o extrator lê o CORPO do laço, e não o idioma (controle sobre fonte sintética)", () => {
    const sintetico = `
      do $$ begin
        foreach t in array array['publicada_a','publicada_b'] loop
          execute format('alter publication supabase_realtime add table public.%I', t);
        end loop;
        foreach t in array array['so_rls'] loop
          execute format('alter table public.%I enable row level security', t);
        end loop;
      end $$;
      alter publication supabase_realtime add table public.avulsa;
      alter publication supabase_realtime drop table public.publicada_b;
    `;
    expect(
      [...publicacaoDe(sintetico)].sort(),
      "`so_rls` só liga RLS — se ela aparecer, o extrator voltou a medir o idioma",
    ).toEqual(["avulsa", "publicada_a"]);
  });

  it("nenhuma assinatura NOVA aponta para tabela fora da publicação", () => {
    const fora: string[] = [];
    for (const [tabela, arquivos] of assinadas) {
      if (publicacao.has(tabela)) continue;
      if (DIVIDA_CONHECIDA[tabela]) continue;
      fora.push(`${tabela} — assinada em ${arquivos.join(", ")}`);
    }
    expect(
      fora,
      "Esta tela assina uma tabela que NÃO está na publicação `supabase_realtime` do " +
        "baseline.sql. O canal vai subir, o subscribe vai devolver SUBSCRIBED, e " +
        "nenhum evento chega nunca — a tela só muda no reload. Acrescente a tabela " +
        "à publicação numa migration E no apêndice do baseline.",
    ).toEqual([]);
  });

  it("a dívida conhecida não guarda tabela que já foi consertada", () => {
    // Se alguém acrescentar uma delas à publicação, a entrada aqui vira mentira
    // — e uma lista de dívida com item quitado ensina a não confiar nela.
    const quitadas = Object.keys(DIVIDA_CONHECIDA).filter((t) => publicacao.has(t));
    expect(quitadas, "já estão na publicação: tire da lista de dívida").toEqual([]);
  });

  it("toda dívida explica onde está", () => {
    for (const [t, motivo] of Object.entries(DIVIDA_CONHECIDA)) {
      expect(motivo.length, `${t} sem motivo escrito`).toBeGreaterThan(20);
    }
  });

  it("as tabelas que saíram da publicação continuam fora dela (#3697)", () => {
    const voltaram = Object.keys(SEM_CONSUMIDOR_CONHECIDO).filter((t) => publicacao.has(t));
    expect(
      voltaram,
      "Estas tabelas foram tiradas da publicação `supabase_realtime` na 9046 porque " +
        "NINGUÉM as assina, e voltaram. Se a volta é proposital, apague a entrada de " +
        "`SEM_CONSUMIDOR_CONHECIDO` e escreva o consumidor; se não, o `drop` do baseline " +
        "não pegou.",
    ).toEqual([]);
  });

  it("ninguém assina o que saiu da publicação — é o que sustenta a saída", () => {
    const assinadasDeNovo: string[] = [];
    for (const tabela of Object.keys(SEM_CONSUMIDOR_CONHECIDO)) {
      const arquivos = assinadas.get(tabela);
      if (arquivos) assinadasDeNovo.push(`${tabela} — assinada em ${arquivos.join(", ")}`);
    }
    expect(
      assinadasDeNovo,
      "Esta tabela está FORA da publicação `supabase_realtime` (9046, #3697) e alguém " +
        "passou a assiná-la. Devolva-a para a publicação numa migration E no baseline — " +
        "ou desfaça a assinatura. Do jeito que está, o canal sobe e nunca entrega evento.",
    ).toEqual([]);
  });

  it("toda tabela removida diz por que saiu", () => {
    for (const [t, motivo] of Object.entries(SEM_CONSUMIDOR_CONHECIDO)) {
      expect(motivo.length, `${t} sem motivo escrito`).toBeGreaterThan(20);
    }
  });
});
