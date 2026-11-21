/**
 * Cópia pra área de transferência que funciona TAMBÉM em contexto não-seguro
 * (self-host servindo http://IP):
 */

/** Container do fallback do textarea. */
function containerDoFallback(): Element {
  let atual: Element | null = document.activeElement;
  while (atual) {
    if (atual.matches('dialog, [role="dialog"], [role="alertdialog"]')) return atual;
    atual = atual.parentElement;
  }
  return document.body;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // permissão negada / documento sem foco — tenta o fallback abaixo
    }
  }
  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  // #2580: o textarea nasce DENTRO do diálogo/elemento ativo (focus trap) e
  // recebe focus() ANTES de select() — browsers só selecionam o textarea …
  const focoAnterior = document.activeElement;
  containerDoFallback().appendChild(textarea);
  textarea.focus();
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  textarea.remove();
  if (focoAnterior instanceof HTMLElement) focoAnterior.focus({ preventScroll: true });
  return ok;
}
