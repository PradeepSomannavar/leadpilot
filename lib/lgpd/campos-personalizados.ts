
export interface CampoLegivel {
  rotulo: string;
  valor: string;
}

interface Question {
  label: string;
  type: string;
}


export function perguntasDosGrafos(graphs: readonly unknown[]): Map<string, Question> {
  const map = new Map<string, Question>();
  for (const g of graphs) {
    const nodes = (g as { nodes?: unknown } | null)?.nodes;
    if (!Array.isArray(nodes)) continue;
    for (const n of nodes) {
      const no = n as { type?: unknown; config?: { key?: unknown; label?: unknown; type?: unknown } };
      const c = no.config;
      if (no.type !== "collect" || typeof c?.key !== "string" || map.has(c.key)) continue;
      map.set(c.key, {
        label: typeof c.label === "string" && c.label.trim() ? c.label : legivel(c.key),
        type: typeof c.type === "string" ? c.type : "text",
      });
    }
  }
  return map;
}


export function legivel(key: string): string {
  const text = key.replace(/[_-]+/g, " ").trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : key;
}

export function camposLegiveis(
  customFields: Record<string, unknown>,
  questions: Map<string, Question>,
): { campos: CampoLegivel[]; cpfInformado: boolean } {
  const fields: CampoLegivel[] = [];
  let cpfProvided = false;
  for (const [key, raw] of Object.entries(customFields)) {
    if (raw === null || raw === undefined || raw === "") continue;
    const question = questions.get(key);
    if (question?.type === "cpf" || (!question && key.toLowerCase() === "cpf")) {
      cpfProvided = true;
      continue;
    }
    fields.push({
      rotulo: question?.label ?? legivel(key),
      valor: typeof raw === "string" ? raw : JSON.stringify(raw),
    });
  }
  return { campos: fields, cpfInformado: cpfProvided };
}
