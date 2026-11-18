/** Só traduz o vocabulário do validador, nunca texto digitado no e-mail. */
export function traduzirProblemaDoPasso(problema: string, t: (texto: string) => string): string {
  switch (problema) {
    case "Remove the unavailable variables before activating.": return t("Remove the unavailable variables before activating.");
    case "Enter the email subject.": return t("Enter the email subject.");
    case "Write the email body.": return t("Write the email body.");
    case "The wait must be at least 1 business day.": return t("The wait must be at least 1 business day.");
    case "Write the WhatsApp message.": return t("Write the WhatsApp message.");
    case "Give the task a title.": return t("Give the task a title.");
    case "The branch needs at least one step on one of the sides.": return t("The branch needs at least one step on one of the sides.");
    default: return problema;
  }
}
