


const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function isImage(type: string | undefined): boolean {
  return !!type && type.split(";")[0]!.trim().toLowerCase().startsWith("image/");
}


export function imagemDoClipboard(data: DataTransfer | null, timestamp: Date): File | null {
  if (!data) return null;

  const ofList = Array.from(data.files ?? []).find((f) => isImage(f.type));
  const ofItems = ofList
    ? null
    : Array.from(data.items ?? [])
        .filter((i) => i.kind === "file" && isImage(i.type))
        .map((i) => i.getAsFile())
        .find((f): f is File => f !== null);

  const file = ofList ?? ofItems ?? null;


  if (!file || file.size <= 0) return null;

  return new File([file], nameOfPaste(file, timestamp), {
    type: file.type,
    lastModified: file.lastModified,
  });
}


function nameOfPaste(file: File, timestamp: Date): string {
  const generic = !file.name || /^image\.[a-z0-9]+$/i.test(file.name);
  if (!generic) return file.name;

  const ext = EXT_BY_MIME[file.type.split(";")[0]!.trim().toLowerCase()] ?? "png";
  const iso = timestamp.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `imagem-colada-${iso}.${ext}`;
}
