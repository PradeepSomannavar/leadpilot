const t = (texto: string) => texto;

const ROTULO_FIXO = "Fila do dia";
const ROTULOS = { aberta: "Open" } as const;

export const tDireto = (texto: string) => t(texto);

export function PainelDoDia({ estado }: { estado: keyof typeof ROTULOS }) {
  return (
    <div>
      <p>{t("Fila atualizada")}</p>
      <p>{t(ROTULO_FIXO)}</p>
      <p>{t(ROTULOS[estado])}</p>
      <p>{tDireto("sem chave nenhuma")}</p>
    </div>
  );
}
