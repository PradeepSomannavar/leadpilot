const t = (text: string) => text;

const LABELS = {
  naFila: "In queue",
  emAtendimento: "In progress",
} as const;

export const directTranslation = (text: string) => t(text);

export function OperatorPanel({ etapa: stage }: { etapa: keyof typeof LABELS }) {
  return (
    <p>
      {t("Fila atualizada")} · {t(LABELS[stage])} · {directTranslation("sem chave nenhuma")}
    </p>
  );
}
