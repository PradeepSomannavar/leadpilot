
export type EnvironmentSource = Record<string, string | undefined>;

export interface WhatsAppTransport {
  apontado: boolean;
  comChave: boolean;
}

const PLACEHOLDER_OF_KEY = "dev_plaintext_change_me";

function filled(src: EnvironmentSource, name: string): boolean {
  return (src[name] ?? "").trim() !== "";
}

export function readWhatsAppTransport(src: EnvironmentSource): WhatsAppTransport {
  return {
    apontado: filled(src, "WAHA_API_BASE_URL"),
    comChave:
      filled(src, "WAHA_API_KEY") && src.WAHA_API_KEY?.trim() !== PLACEHOLDER_OF_KEY,
  };
}
