
/** Container do fallback do textarea. */
function containerOfFallback(): Element {
  let current: Element | null = document.activeElement;
  while (current) {
    if (current.matches('dialog, [role="dialog"], [role="alertdialog"]')) return current;
    current = current.parentElement;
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
  const focusPrevious = document.activeElement;
  containerOfFallback().appendChild(textarea);
  textarea.focus();
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  textarea.remove();
  if (focusPrevious instanceof HTMLElement) focusPrevious.focus({ preventScroll: true });
  return ok;
}
