import { describe, expect, it } from "vitest";

import { eixoDoDossie } from "@/lib/leads/timeline-query";

const LEAD = "11111111-1111-4111-8111-111111111111";
const IRMAO = "22222222-2222-4222-8222-222222222222";
const CONTATO = "33333333-3333-4333-8333-333333333333";

describe("eixoDoDossie", () => {
  it("sem contato, não há segundo lado — quem chama usa igualdade simples", () => {
    // O `null` NÃO é ausência de resposta: é a resposta. Era este o caso que
    // não tinha porta nenhuma (25% dos leads, 64% das atividades).
    expect(eixoDoDossie(LEAD, null)).toBeNull();
  });

  it("ancora no lead — a porta que o negócio sem contato não tinha", () => {
    expect(eixoDoDossie(LEAD, CONTATO)).toContain(`lead_id.eq.${LEAD}`);
  });

  it("preserva a atividade da CONVERSA: contato do lead E lead_id nulo, juntos", () => {
    const eixo = eixoDoDossie(LEAD, CONTATO)!;
    expect(eixo).toMatch(/and\([^)]*contact_id\.eq\.33333333-3333-4333-8333-333333333333[^)]*\)/);
    expect(eixo).toMatch(/and\([^)]*lead_id\.is\.null[^)]*\)/);
  });

  it("o negócio IRMÃO fica de fora: nenhum lado o nomeia", () => {
    expect(eixoDoDossie(LEAD, CONTATO)).not.toContain(IRMAO);
  });

  it("o lado do contato NUNCA aparece sem a restrição de lead nulo", () => {
    const eixo = eixoDoDossie(LEAD, CONTATO)!;
    const semARestricao = eixo.replace(/and\([^)]*\)/g, "");
    expect(semARestricao).not.toContain("contact_id");
  });
});
