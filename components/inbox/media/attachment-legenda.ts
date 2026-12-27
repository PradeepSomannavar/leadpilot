export function attachmentSupportsCaption(file: File): boolean {
  return !file.type.startsWith("audio/");
}

export function captionIndex(files: File[]): number {
  return files.findIndex(attachmentSupportsCaption);
}
