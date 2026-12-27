import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const DEBT_KNOWN: Record<string, string> = {
  channel_sessions: "assinada por hooks de canal; entrou antes deste gate",
  contacts: "assinada pela ficha do contato; entrou antes deste gate",
  crm_pipelines: "assinada pela tela de funis; entrou antes deste gate",
  system_update_runs: "assinada pela tela de atualização; entrou antes deste gate",
  system_version: "assinada pela tela de atualização; entrou antes deste gate",
};

const WITHOUT_CONSUMER_KNOWN: Record<string, string> = {
  ai_agents: "a tela de agentes lê por PostgREST; nenhum canal abre nela",
  crm_lead_risk_states: "o risco é lido junto do negócio; nenhum canal assina",
  crm_lead_reactivations: "a proposta de reativação é lida pela tela; nenhum canal assina",
};

function publicationOf(sql: string): Set<string> {
  const inside = new Set<string>();

  const events: { idx: number; lote?: string; op?: string; tabela?: string }[] = [];
  for (const m of sql.matchAll(/foreach\s+t\s+in\s+array\s+array\[(.*?)\]([\s\S]*?)end loop/gs)) {
    if (!/alter publication supabase_realtime add table/i.test(m[2]!)) continue;
    events.push({ idx: m.index ?? 0, lote: m[1]! });
  }
  for (const m of sql.matchAll(
    /alter publication supabase_realtime (add|drop) table public\.(\w+)/g,
  ))
    events.push({ idx: m.index ?? 0, op: m[1]!, tabela: m[2]! });
  events.sort((a, b) => a.idx - b.idx);

  for (const e of events) {
    if (e.lote !== undefined) {


      for (const t of e.lote.matchAll(/'([a-z_]+)'/g)) inside.add(t[1]!);
    } else if (e.op === "drop") {
      inside.delete(e.tabela!);
    } else {
      inside.add(e.tabela!);
    }
  }
  return inside;
}

function publicationBaseline(): Set<string> {
  return publicationOf(readFileSync(path.join(ROOT, "supabase/baseline.sql"), "utf8"));
}

function signedInCode(): Map<string, string[]> {
  const achadas = new Map<string, string[]>();
  const scan = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry.startsWith(".")) continue;
      const complete = path.join(dir, entry);
      if (statSync(complete).isDirectory()) scan(complete);
      else if (/\.tsx?$/.test(entry)) {


        if (/\.(test|spec)\.tsx?$/.test(entry)) continue;
        const source = readFileSync(complete, "utf8");
        if (!/postgres_changes|postgresChanges|useRealtimeChannel/.test(source)) continue;
        for (const m of source.matchAll(/table:\s*"([a-z_]+)"/g)) {
          const rel = path.relative(ROOT, complete);
          achadas.set(m[1]!, [...(achadas.get(m[1]!) ?? []), rel]);
        }
      }
    }
  };
  for (const root of ["hooks", "components", "app", "lib"]) scan(path.join(ROOT, root));
  return achadas;
}

describe("realtime: subscription without publication never receives event", () => {
  const publication = publicationBaseline();
  const signed = signedInCode();

  it("the scan sees both ends (otherwise the green is not valid)", () => {


    expect(publication.size, "publicação vazia: o extrator do baseline quebrou").toBeGreaterThan(5);
    expect(signed.size, "nenhuma assinatura achada: o extrator do código quebrou").toBeGreaterThan(3);
  });

  it("the extractor reads the BODY of the loop, not the language (control over synthetic source)", () => {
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
      [...publicationOf(sintetico)].sort(),
      "`so_rls` só liga RLS — se ela aparecer, o extrator voltou a medir o idioma",
    ).toEqual(["avulsa", "publicada_a"]);
  });

  it("no NEW signature points to table outside the publication", () => {
    const out: string[] = [];
    for (const [table, files] of signed) {
      if (publication.has(table)) continue;
      if (DEBT_KNOWN[table]) continue;
      out.push(`${table} — assinada em ${files.join(", ")}`);
    }
    expect(
      out,
      "Esta tela assina uma tabela que NÃO está na publicação `supabase_realtime` do " +
        "baseline.sql. O canal vai subir, o subscribe vai devolver SUBSCRIBED, e " +
        "nenhum evento chega nunca — a tela só muda no reload. Acrescente a tabela " +
        "à publicação numa migration E no apêndice do baseline.",
    ).toEqual([]);
  });

  it("the known debt does not keep a table that has already been fixed", () => {


    const quitadas = Object.keys(DEBT_KNOWN).filter((t) => publication.has(t));
    expect(quitadas, "já estão na publicação: tire da lista de dívida").toEqual([]);
  });

  it("every debt explains where it is", () => {
    for (const [t, reason] of Object.entries(DEBT_KNOWN)) {
      expect(reason.length, `${t} sem motivo escrito`).toBeGreaterThan(20);
    }
  });

  it("the tables that were removed from the publication remain outside of it (#3697)", () => {
    const returned = Object.keys(WITHOUT_CONSUMER_KNOWN).filter((t) => publication.has(t));
    expect(
      returned,
      "Estas tabelas foram tiradas da publicação `supabase_realtime` na 9046 porque " +
        "NINGUÉM as assina, e voltaram. Se a volta é proposital, apague a entrada de " +
        "`SEM_CONSUMIDOR_CONHECIDO` e escreva o consumidor; se não, o `drop` do baseline " +
        "não pegou.",
    ).toEqual([]);
  });

  it("no one signs what comes out of the publication — that’s what supports the output", () => {
    const signedOfNew: string[] = [];
    for (const table of Object.keys(WITHOUT_CONSUMER_KNOWN)) {
      const files = signed.get(table);
      if (files) signedOfNew.push(`${table} — assinada em ${files.join(", ")}`);
    }
    expect(
      signedOfNew,
      "Esta tabela está FORA da publicação `supabase_realtime` (9046, #3697) e alguém " +
        "passou a assiná-la. Devolva-a para a publicação numa migration E no baseline — " +
        "ou desfaça a assinatura. Do jeito que está, o canal sobe e nunca entrega evento.",
    ).toEqual([]);
  });

  it("every table removed says why it left", () => {
    for (const [t, reason] of Object.entries(WITHOUT_CONSUMER_KNOWN)) {
      expect(reason.length, `${t} sem motivo escrito`).toBeGreaterThan(20);
    }
  });
});
