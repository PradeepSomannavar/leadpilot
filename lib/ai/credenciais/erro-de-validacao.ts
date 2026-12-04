
import { PROVEDOR_DO_JEV } from "@/lib/ai/decisao/credencial";

export interface ErroDescrito {
  frase: string;

  chaveErrada: boolean;

  generico: boolean;
}

const NETWORK = "Couldn't reach the provider from this server. Revalidate later.";


const TYPESAFE_REFUSAL = {
  chave: "TypeSafe rejected the key. Check that you copied it in full or generate a new one.",
  chaveOuCredito: "TypeSafe rejected the key. Check that it's complete and that your TypeSafe account has credit.",
} as const;


const OPENROUTER_REFUSAL = {
  chave: "OpenRouter rejected the key. Check that you copied all of it or generate a new one.",
  chaveOuCredito: "OpenRouter rejected the key. Check that it's complete and that the OpenRouter account has credit.",
} as const;


type ProviderRefusal = { chave: string; chaveOuCredito: string };

const REFUSAL_BY_PROVIDER: Readonly<Record<string, ProviderRefusal>> = {
  [PROVEDOR_DO_JEV]: TYPESAFE_REFUSAL,
  openrouter: OPENROUTER_REFUSAL,
};

export function descreverErroDeValidacao(code: string | null, provider?: string): ErroDescrito {
  if (!code) return { frase: "", chaveErrada: false, generico: false };
  const refusal = provider === undefined ? undefined : REFUSAL_BY_PROVIDER[provider];

  if (code === "auth_failed_401") {
    return {
      frase: refusal
        ? refusal.chave
        : "The provider rejected the key. Check that you copied it in full or generate a new one.",
      chaveErrada: true,
      generico: false,
    };
  }



  if (code === "base_url_ausente" || code === "base_url_invalida") {
    return {
      frase:
        "The custom provider's address (base URL) is missing, or it doesn't start with http:// or https://. Edit the credential and enter the API address.",
      chaveErrada: false,
      generico: false,
    };
  }



  if (code === "unsafe_url:dns_failed" || code === "unsafe_url:dns_empty") {
    return {
      frase: "This server couldn't find the address: the name doesn't resolve. Check the base URL.",
      chaveErrada: false,
      generico: false,
    };
  }
  if (code === "unsafe_url:https_required") {
    return {
      frase: "In production, the address (base URL) needs to start with https://.",
      chaveErrada: false,
      generico: false,
    };
  }
  if (code === "unsafe_url:redirect_not_followed") {
    return {
      frase:
        "This address responded with a redirect, and the CRM doesn't follow redirects on an address registered by the company. Enter the final API address.",
      chaveErrada: false,
      generico: false,
    };
  }
  if (code.startsWith("unsafe_url:")) {
    return {
      frase:
        "This address isn't accepted: an address registered by the company can't point to the server's internal network (localhost, a private IP, or an internal service).",
      chaveErrada: false,
      generico: false,
    };
  }

  if (code === "provider_status_404") {
    return {
      frase:
        "This address didn't respond at /models. Check the base URL: it should point to the root of an OpenAI-compatible API.",
      chaveErrada: false,
      generico: false,
    };
  }

  if (code === "provider_status_429") {
    return {
      frase: "The provider rate-limited this key. Try again in a few minutes.",
      chaveErrada: false,
      generico: false,
    };
  }



  if (/^provider_status_4\d\d$/.test(code)) {
    return {
      frase: refusal
        ? refusal.chaveOuCredito
        : "The provider rejected the key. Check that it's complete and that the account with the provider has credit.",
      chaveErrada: true,
      generico: false,
    };
  }

  if (/^provider_status_5\d\d$/.test(code)) {
    return {
      frase: "The provider is down. The key might be fine; revalidate later.",
      chaveErrada: false,
      generico: false,
    };
  }

  if (
    code === "AbortError" ||
    code === "TimeoutError" ||
    code === "network_error" ||


    code === "TypeError"
  ) {
    return { frase: NETWORK, chaveErrada: false, generico: false };
  }

  return { frase: `Validation failed (${code}).`, chaveErrada: false, generico: true };
}
