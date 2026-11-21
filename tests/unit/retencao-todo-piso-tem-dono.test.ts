import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const POLITICA = readFileSync(join(RAIZ, "lib", "retencao", "politica.ts"), "utf8");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");

/** O par é procurado DENTRO do corpo desta função. */
const DONO_NO_SQL: Record<string, string> = {
  FILA: "fn_podar_fila_de_jobs",
  AUDITORIA: "fn_expurgar_auditoria_vencida",
  ESPELHO_AGENDA: "fn_expurgar_espelho_da_agenda",
  CONVERSA_DO_CASO: "fn_expurgar_conversa_do_caso_vencida",
  PASSAGEM: "fn_expurgar_passagens_vencidas",
  AVISO_DE_CASO: "fn_expurgar_avisos_de_caso_vencidos",
  PROSPECCAO: "fn_expurgar_prospeccao_vencida",
  // migration 0421 — as observações do Jev. Entra no MESMO commit da migration.
  OBSERVACOES_DO_JEV: "fn_expurgar_observacoes_do_jev",
  // migration 0428 — os candidatos ao golden set (issue #1695).
  CANDIDATOS_GOLDEN: "fn_expurgar_candidatos_do_golden",
  // migration 0587 — as tabelas append-only da IA, no MESMO commit da migration.
  TELEMETRIA_DE_IA: "fn_expurgar_telemetria_de_ia_vencida",
  RITMO_DE_ENVIO: "fn_expurgar_ritmo_de_envio_vencido",
  COPIAS_ENVIADAS: "fn_expurgar_copias_enviadas_vencidas",
  CHECKPOINTS: "fn_expurgar_checkpoints_superados",
};

const DONO_POR_COLUNA: Record<string, readonly [string, string]> = {
  MIDIA: ["fn_enfileirar_midia_vencida", "o.media_retention_days"],
};

const SEM_FUNCAO_NO_SQL: Record<string, string> = {
  CAPTACAO: "admin client",
  RASCUNHO: "admin client",
};

function paresDeclarados(): string[] {
  const nomes = [...POLITICA.matchAll(/export const RETENCAO_([A-Z_]+)_DIAS_PADRAO\b/g)]
    .map((m) => m[1] as string);
  return [...new Set(nomes)].sort();
}

function valor(prefixo: string, qual: "PADRAO" | "PISO"): number {
  const m = new RegExp(`export const RETENCAO_${prefixo}_DIAS_${qual}\\s*=\\s*(\\d+)`).exec(POLITICA);
  if (!m) throw new Error(`INSTRUMENTO: não achei RETENCAO_${prefixo}_DIAS_${qual} em politica.ts`);
  return Number(m[1]);
}

function corpoDaFuncao(nome: string): string {
  const i = BASELINE.lastIndexOf(`create or replace function public.${nome}(`);
  if (i < 0) throw new Error(`INSTRUMENTO: função ${nome} não existe no baseline`);
  const fim = BASELINE.indexOf("$$;", i);
  return BASELINE.slice(i, fim > i ? fim : i + 4000);
}

describe("todo piso de retenção tem dono no SQL, ou isenção escrita", () => {
  it("a varredura acha os pares (guarda de vacuidade)", () => {
    // Um regex que parasse de casar devolveria lista vazia, e todo o resto
    // passaria medindo nada — verde por instrumento morto.
    expect(paresDeclarados().length).toBeGreaterThanOrEqual(4);
  });

  it("todo par declarado está mapeado: ou tem função dona, ou está isento", () => {
    // É este caso que faz a lista deixar de ser fixa. Um quinto par exportado
    // amanhã cai aqui até alguém decidir a qual dos dois lados ele pertence.
    const orfaos = paresDeclarados().filter(
      (p) => !(p in DONO_NO_SQL) && !(p in DONO_POR_COLUNA) && !(p in SEM_FUNCAO_NO_SQL),
    );
    expect(
      orfaos,
      "Par de retenção exportado em politica.ts sem dono: acrescente a função " +
        "que o aplica em DONO_NO_SQL, ou isente em SEM_FUNCAO_NO_SQL escrevendo " +
        "a razão em politica.ts. Piso que só existe no TypeScript é decorativo.",
    ).toEqual([]);
  });

  it.each(Object.keys(DONO_NO_SQL))("o piso de %s está no corpo da função dele", (prefixo) => {
    const fn = DONO_NO_SQL[prefixo] as string;
    const esperado = `greatest(coalesce(p_retencao_dias, ${valor(prefixo, "PADRAO")}), ${valor(prefixo, "PISO")})`;
    // Dentro do CORPO da função, e não no arquivo inteiro: fila e espelho têm os
    // mesmos números, e a busca ampla deixaria um cobrir o sumiço do outro.
    expect(corpoDaFuncao(fn)).toContain(esperado);
  });

  it.each(Object.keys(DONO_POR_COLUNA))("o piso de %s está no corpo da função dele", (prefixo) => {
    const [fn, coluna] = DONO_POR_COLUNA[prefixo] as readonly [string, string];
    const esperado = `greatest(coalesce(${coluna}, ${valor(prefixo, "PADRAO")}), ${valor(prefixo, "PISO")})`;
    expect(corpoDaFuncao(fn)).toContain(esperado);
  });

  it.each(Object.entries(SEM_FUNCAO_NO_SQL))(
    "a isenção de %s tem a razão escrita em politica.ts",
    (prefixo, trecho) => {
      const i = POLITICA.indexOf(`RETENCAO_${prefixo}_DIAS_PADRAO`);
      expect(i).toBeGreaterThan(-1);
      // A razão vive nas ~40 linhas ao redor da declaração — onde o próximo
      // leitor vai procurar, e não num doc que morre com a entrega.
      expect(POLITICA.slice(Math.max(0, i - 2500), i + 500)).toContain(trecho);
    },
  );
});
