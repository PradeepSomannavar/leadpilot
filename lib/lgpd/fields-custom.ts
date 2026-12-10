
export interface ReadableField {
  rotulo: string;
  valor: string;
}

interface Question {
  label: string;
  type: string;
}


export function graphQuestions(graphs: readonly unknown[]): Map<string, Question> {
  const map = new Map<string, Question>();
  for (const g of graphs) {
    const nodes = (g as { nodes?: unknown } | null)?.nodes;
    if (!Array.isArray(nodes)) continue;
    for (const n of nodes) {
      const no = n as { type?: unknown; config?: { key?: unknown; label?: unknown; type?: unknown } };
      const c = no.config;
      if (no.type !== "collect" || typeof c?.key !== "string" || map.has(c.key)) continue;
      map.set(c.key, {
        label: typeof c.label === "string" && c.label.trim() ? c.label : readable(c.key),
        type: typeof c.type === "string" ? c.type : "text",
      });
    }
  }
  return map;
}


export function readable(key: string): string {
  const text = key.replace(/[_-]+/g, " ").trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : key;
}

export function readableFields(
  customFields: Record<string, unknown>,
  questions: Map<string, Question>,
): { campos: ReadableField[]; cpfInformado: boolean } {
  const fields: ReadableField[] = [];
  let cpfProvided = false;
  for (const [key, raw] of Object.entries(customFields)) {
    if (raw === null || raw === undefined || raw === "") continue;
    const question = questions.get(key);
    if (question?.type === "cpf" || (!question && key.toLowerCase() === "cpf")) {
      cpfProvided = true;
      continue;
    }
    fields.push({
      rotulo: question?.label ?? readable(key),
      valor: typeof raw === "string" ? raw : JSON.stringify(raw),
    });
  }
  return { campos: fields, cpfInformado: cpfProvided };
}
