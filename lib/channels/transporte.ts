/** O TRANSPORTE DE WHATSAPP DESTA INSTALAÇÃO ESTÁ DE PÉ? */

/** Ambiente injetável — mesma forma que `lib/instalacao/ambiente.ts` usa. */
export type FonteDeAmbiente = Record<string, string | undefined>;

export interface TransporteDeWhatsapp {
  /** O endereço do serviço está configurado? */
  apontado: boolean;
  /** E a chave dele — de verdade, não o placeholder que o kit deixa? */
  comChave: boolean;
}

/** O valor que o `.env.example` traz e que NÃO conta como chave configurada. */
const PLACEHOLDER_DA_CHAVE = "dev_plaintext_change_me";

function preenchida(src: FonteDeAmbiente, nome: string): boolean {
  return (src[nome] ?? "").trim() !== "";
}

export function lerTransporteDeWhatsapp(src: FonteDeAmbiente): TransporteDeWhatsapp {
  return {
    apontado: preenchida(src, "WAHA_API_BASE_URL"),
    comChave:
      preenchida(src, "WAHA_API_KEY") && src.WAHA_API_KEY?.trim() !== PLACEHOLDER_DA_CHAVE,
  };
}
