


function asText(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (typeof value === "number") return String(value);
  return null;
}

function asCode(value: unknown): string | null {


  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function ofObject(error: object): string | null {
  const obj = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
  const parts: string[] = [];
  const text = asText(obj.message) ?? asText(obj.details) ?? asText(obj.hint);
  if (text) parts.push(text);
  const code = asCode(obj.code);
  if (code) parts.push(`código ${code}`);
  if (parts.length > 0) return parts.join(" — ");



  const fields = Object.keys(error);
  return fields.length > 0 ? `error with no message (fields: ${fields.join(", ")})` : "error with no message";
}


export function mensagemDeErro(error: unknown, limit?: number): string {
  let text: string;
  if (error instanceof Error) {
    const code = asCode((error as { code?: unknown }).code);
    text = code ? `${error.message} — código ${code}` : error.message;
  } else if (error !== null && typeof error === "object") {
    text = ofObject(error) ?? "error with no message";
  } else {
    text = String(error);
  }
  return limit !== undefined && text.length > limit ? text.slice(0, limit) : text;
}
