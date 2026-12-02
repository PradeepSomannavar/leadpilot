import { describe, expect, it } from "vitest";

import type { Prospect } from "@/lib/prospecting/schema";
import {
  MOTIVOS_DE_EXCLUSAO,
  TEXTO_DO_MOTIVO,
  montarPrevia,
  type CandidatoNaPlanilha,
  type LinhaExcluida,
} from "./importacao-previa";

function prospect(phone: string, name = "Empresa Exemplo"): Prospect & { phone: string } {
  return {
    key: `planilha:${phone}`,
    name,
    phone,
    website: null,
    category: null,
    address: null,
    maps_url: null,
    rating: null,
    reviews: null,
    emails: [],
    socials: [],
  };
}

function candidate(row: number, phone: string): CandidatoNaPlanilha {
  return { linha: row, prospect: prospect(phone) };
}

const PHONE_A = "+5511900000001";
const PHONE_B = "+5511900000002";
const PHONE_C = "+5511900000003";

function withoutSources() {
  return { contatos: new Set<string>(), suprimidos: new Set<string>() };
}

describe("Build preview — included and excluded rows", () => {
  it("Without exclusions, everyone is accepted", () => {
    const preview = montarPrevia(
      { candidatos: [candidate(2, PHONE_A), candidate(3, PHONE_B)], erros: [] },
      withoutSources(),
    );
    expect(preview.entram.map((c) => c.linha)).toEqual([2, 3]);
    expect(preview.fora).toEqual([]);
    expect(preview.total_linhas).toBe(2);
  });

  it("An existing CRM contact phone is excluded with a written reason", () => {
    const previewLocal = montarPrevia(
      { candidatos: [candidate(2, PHONE_A), candidate(3, PHONE_B)], erros: [] },
      { contatos: new Set([PHONE_B]), suprimidos: new Set<string>() },
    );
    expect(previewLocal.entram.map((c) => c.prospect.phone)).toEqual([PHONE_A]);
    expect(previewLocal.fora).toEqual([
      {
        linha: 3,
        telefone: PHONE_B,
        codigo: "contato_do_crm",
        motivo: TEXTO_DO_MOTIVO.contato_do_crm,
      },
    ]);
    expect(previewLocal.resumo.contato_do_crm).toBe(1);
  });

  it("An LGPD deletion request takes precedence over existing CRM contact status", () => {
    const previewLocal2 = montarPrevia(
      { candidatos: [candidate(2, PHONE_A)], erros: [] },
      { contatos: new Set([PHONE_A]), suprimidos: new Set([PHONE_A]) },
    );
    expect(previewLocal2.entram).toEqual([]);
    expect(previewLocal2.fora[0]).toMatchObject({ codigo: "suprimido_lgpd", linha: 2 });
    expect(previewLocal2.resumo.suprimido_lgpd).toBe(1);
    expect(previewLocal2.resumo.contato_do_crm).toBe(0);
  });

  it("Spreadsheet rejections count in totals and summary without losing row numbers", () => {
    const errors: LinhaExcluida[] = [
      { linha: 3, telefone: null, codigo: "sem_telefone", motivo: TEXTO_DO_MOTIVO.sem_telefone },
      {
        linha: 4,
        telefone: null,
        codigo: "telefone_invalido",
        motivo: TEXTO_DO_MOTIVO.telefone_invalido,
      },
    ];
    const previewLocal3 = montarPrevia({ candidatos: [candidate(2, PHONE_A)], erros: errors }, withoutSources());
    expect(previewLocal3.total_linhas).toBe(3);
    expect(previewLocal3.resumo.sem_telefone).toBe(1);
    expect(previewLocal3.resumo.telefone_invalido).toBe(1);
  });

  it("Output preserves spreadsheet order across file and database rejections", () => {
    const errorsLocal: LinhaExcluida[] = [
      { linha: 4, telefone: null, codigo: "sem_nome", motivo: TEXTO_DO_MOTIVO.sem_nome },
    ];
    const previewLocal4 = montarPrevia(
      { candidatos: [candidate(2, PHONE_A), candidate(3, PHONE_B), candidate(5, PHONE_C)], erros: errorsLocal },
      { contatos: new Set([PHONE_C]), suprimidos: new Set([PHONE_B]) },
    );
    expect(previewLocal4.fora.map((f) => [f.linha, f.codigo])).toEqual([
      [3, "suprimido_lgpd"],
      [4, "sem_nome"],
      [5, "contato_do_crm"],
    ]);
  });

  it("Summary includes ALL reasons, even zero counts, so the screen retains columns", () => {
    const previewLocal5 = montarPrevia({ candidatos: [candidate(2, PHONE_A)], erros: [] }, withoutSources());
    expect(Object.keys(previewLocal5.resumo).sort()).toEqual([...MOTIVOS_DE_EXCLUSAO].sort());
    expect(Object.values(previewLocal5.resumo).every((n) => n === 0)).toBe(true);
  });
});
