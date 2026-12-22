import { z } from "zod";

/** Optionale Query-ID der Handelsbestätigungs-Flex-Query (leer = keine). */
const confirmQueryId = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : null))
  .pipe(
    z
      .string()
      .regex(/^\d{3,12}$/, "Die Query-ID ist eine Zahl (Client Portal → Flex Queries)")
      .nullable(),
  );

/** Eingaben beim Anlegen einer Flex-Verbindung. */
export const connectionInputSchema = z
  .object({
    label: z.string().trim().min(1, "Bitte einen Namen angeben").max(60, "Höchstens 60 Zeichen"),
    kind: z.enum(["single", "master"], { message: "Kontoart wählen" }),
    token: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{10,64}$/, "Der Token besteht aus 10 bis 64 Ziffern oder Buchstaben"),
    queryId: z
      .string()
      .trim()
      .regex(/^\d{3,12}$/, "Die Query-ID ist eine Zahl (Client Portal → Flex Queries)"),
    confirmQueryId,
    masterAccountId: z
      .string()
      .trim()
      .toUpperCase()
      .optional()
      .transform((v) => (v ? v : null))
      .pipe(
        z
          .string()
          .regex(/^[A-Z]{1,2}\d{5,9}$/, "Konto-ID wie F1234567")
          .nullable(),
      ),
    historyStart: z
      .string()
      .optional()
      .transform((v) => (v ? v : null))
      .pipe(z.iso.date({ message: "Datum ungültig" }).nullable()),
    tokenExpiresAt: z
      .string()
      .optional()
      .transform((v) => (v ? v : null))
      .pipe(z.iso.date({ message: "Datum ungültig" }).nullable()),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "master" && !v.masterAccountId) {
      ctx.addIssue({
        code: "custom",
        path: ["masterAccountId"],
        message: "Für ein Master-Konto die Konto-ID des Masters angeben",
      });
    }
  })
  .transform((v) => ({ ...v, masterAccountId: v.kind === "master" ? v.masterAccountId : null }));

export type ConnectionInput = z.infer<typeof connectionInputSchema>;

export function parseConnectionInput(form: FormData) {
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return connectionInputSchema.safeParse({
    label: get("label") ?? "",
    kind: get("kind"),
    token: get("token") ?? "",
    queryId: get("queryId") ?? "",
    confirmQueryId: get("confirmQueryId"),
    masterAccountId: get("masterAccountId"),
    historyStart: get("historyStart"),
    tokenExpiresAt: get("tokenExpiresAt"),
  });
}

/** Eingaben beim Bearbeiten einer bestehenden Verbindung (Kontoart und Token bleiben). */
export const connectionEditSchema = z.object({
  label: z.string().trim().min(1, "Bitte einen Namen angeben").max(60, "Höchstens 60 Zeichen"),
  queryId: z
    .string()
    .trim()
    .regex(/^\d{3,12}$/, "Die Query-ID ist eine Zahl (Client Portal → Flex Queries)"),
  confirmQueryId,
  historyStart: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(z.iso.date({ message: "Datum ungültig" }).nullable()),
  tokenExpiresAt: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(z.iso.date({ message: "Datum ungültig" }).nullable()),
});

export function parseConnectionEdit(form: FormData) {
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  return connectionEditSchema.safeParse({
    label: get("label") ?? "",
    queryId: get("queryId") ?? "",
    confirmQueryId: get("confirmQueryId"),
    historyStart: get("historyStart"),
    tokenExpiresAt: get("tokenExpiresAt"),
  });
}
