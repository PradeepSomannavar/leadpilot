import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "lib", "followup");

const ESCRITORES: Record<string, { agenda: "agora" | "futuro" | "nenhum"; nota: string }> = {
  "enroll.ts": {
    agenda: "agora",
    nota: "o enrollment nasce vencido — o insert omite next_eval_at e o default now() do banco decide (0147).",
  },
  "gatilho-etapa.ts": {
    agenda: "agora",
    nota: "o enrollment nasce vencido — o insert omite a coluna e o default now() do banco decide (0147).",
  },
  "gatilho-lead.ts": {
    agenda: "agora",
    nota: "o enrollment nasce vencido — o insert omite a coluna e o default now() do banco decide (0147). A menção no tipo é o campo opcional, igual ao gatilho de etapa.",
  },
  "gatilho-retorno.ts": {
    agenda: "agora",
    nota: "o enrollment nasce vencido — o insert omite a coluna e o default now() do banco decide (0147).",
  },
  "silence-sweep.ts": {
    agenda: "agora",
    nota: "mesmo caso do gatilho de etapa: nasce vencido, insert omite a coluna.",
  },
  "gatilho-caso.ts": {
    agenda: "nenhum",
    nota:
      "O INSERT omite a coluna (default now() do banco, igual ao gatilho de etapa). A única " +
      "menção é `next_eval_at: null` no cancelamento por caso fechado — desagendar não é agendar, " +
      "e `null` não tem relógio para escolher errado.",
  },
  "atendimento.ts": {
    agenda: "nenhum",
    nota:
      "O roteiro de atendimento (0394) nasce 'coletando' com `next_eval_at` NULO de propósito: " +
      "ele é conduzido pelo turno do agente e não tem relógio (o CHECK `relogio_coerente` o põe " +
      "no grupo sem relógio). Omitir a coluna daria o default now() — nulo é não agendar.",
  },
  "encerrar-pela-recusa.ts": {
    agenda: "nenhum",
    nota:
      "Só DESAGENDA: o \"não tenho interesse\" na prospecção cancela a inscrição da prospecção " +
      "gravando `next_eval_at = null`. Mesmo caso de `saida-da-etapa.ts` — `null` não tem relógio.",
  },
  "saida-da-etapa.ts": {
    agenda: "nenhum",
    nota:
      "Só DESAGENDA: cancelar a inscrição quando o negócio SAI da etapa que a armou grava " +
      "`next_eval_at = null`. Mesmo caso de `gatilho-caso.ts` e `pessoa-no-comando-no-turno.ts` — " +
      "`null` não tem relógio para escolher errado.",
  },
  "pessoa-no-comando-no-turno.ts": {
    agenda: "nenhum",
    nota:
      "Só DESAGENDA: cancelar a inscrição quando uma pessoa está no comando grava `next_eval_at = null`. " +
      "O adiamento da política `pause` não escreve aqui: volta como `deferred` e quem agenda é " +
      "`turn-bridge.ts`, já declarado. `null` não tem relógio para escolher errado.",
  },
  "aplicar-inbound.ts": {
    agenda: "nenhum",
    nota:
      "NÃO escreve: a única menção é `.lte('next_eval_at', agora)`, um FILTRO para pegar os " +
      "enrollments já vencidos. O `agora` é o relógio do processo, e aqui isso é aceitável de " +
      "propósito — num filtro, relógio adiantado pega um enrollment alguns segundos cedo e " +
      "atrasado o deixa para o tique seguinte; nenhum dos dois grava data errada, que é o que " +
      "a 0147 existe para impedir.",
  },
  "reactivity.ts": {
    agenda: "agora",
    nota: "'acorde agora' quando o lead responde. É UPDATE, então default não alcança: usa fn_agora().",
  },
  "turn-bridge.ts": {
    agenda: "agora",
    nota:
      "PENDENTE (dono: DevVivo). Três escritas de 'avance agora' com o relógio do processo " +
      "(linhas ~120, ~136, ~163). Mesmo defeito, ainda não consertado — declarado aqui para ficar " +
      "visível em vez de escondido.",
  },
  "node-handlers.ts": {
    agenda: "agora",
    nota:
      "PENDENTE (dono: DevVivo/Arquiteto). Cinco `advance` com next_eval_at = clock() (~254, ~262, " +
      "~290, ~297, ~313). O mesmo arquivo TAMBÉM agenda para o futuro (wait/recheck), e essas são " +
      "legítimas — por isso a classificação é do módulo, e a nota diz onde está a dívida.",
  },
  "engine.ts": {
    agenda: "futuro",
    nota: "backoff de retry e grace do classify — intervalos de minutos, o desvio é irrelevante.",
  },
  "intervencao.ts": {
    agenda: "futuro",
    nota: "retomada de pausa manual: agenda o restante do adiamento, sempre no futuro.",
  },
  "eventos-legiveis.ts": {
    agenda: "nenhum",
    nota: "traduz o campo para a timeline do dossiê; não escreve.",
  },
};

function modulosQueMencionam(): string[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".ts") && !f.includes(".test."))
    .filter((f) => readFileSync(join(DIR, f), "utf8").includes("next_eval_at"))
    .sort();
}

describe("agendamento de follow-up — todo escritor de next_eval_at está declarado", () => {
  it("nenhum módulo escreve next_eval_at sem se declarar (módulo novo derruba este teste)", () => {
    const naoDeclarados = modulosQueMencionam().filter((f) => !(f in ESCRITORES));
    expect(
      naoDeclarados,
      "Módulo novo mexendo em next_eval_at. Declare-o em ESCRITORES dizendo se agenda para AGORA " +
        "(e então use o relógio do BANCO — default now() no insert ou fn_agora() no update, migration 0147) " +
        "ou para o FUTURO (e então o relógio do processo serve). Ver o cabeçalho deste arquivo.",
    ).toEqual([]);
  });

  it("a declaração não envelhece: módulo que saiu da pasta não fica listado", () => {
    const presentes = new Set(modulosQueMencionam());
    const fantasmas = Object.keys(ESCRITORES).filter((f) => !presentes.has(f));
    expect(
      fantasmas,
      "Declarado em ESCRITORES mas não mexe mais em next_eval_at — remova a entrada, senão a lista " +
        "vira arquivo morto e a próxima pessoa confia num inventário que não corresponde ao código.",
    ).toEqual([]);
  });

  it("a dívida conhecida está NOMEADA, não escondida — quem agenda 'agora' e ainda não usa o banco", () => {
    const pendentes = Object.entries(ESCRITORES)
      .filter(([, v]) => v.agenda === "agora" && v.nota.includes("PENDENTE"))
      .map(([f]) => f)
      .sort();
    expect(pendentes).toEqual(["node-handlers.ts", "turn-bridge.ts"]);
  });
});
