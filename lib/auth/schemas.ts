import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email("Invalid email"),
  password: z.string().min(8, "Password must have at least 8 characters"),
});

export type LoginInput = z.infer<typeof loginSchema>;


export const organizationNameSchema = z
  .string()
  .trim()
  .min(2, "Company name must have at least 2 characters")
  .max(120, "Company name must have at most 120 characters");

export const signupSchema = z
  .object({
    org_name: organizationNameSchema,
    cobranca_plan_id: z.string().uuid().optional(),
    continuar_pagamento: z.boolean().optional(),
    email: z.string().email("Invalid email"),
    password: z.string().min(8, "Password must have at least 8 characters"),
    password_confirm: z.string(),
  })
  .refine((v) => v.password === v.password_confirm, {
    path: ["password_confirm"],
    message: "Passwords don't match",
  });

export type SignupInput = z.infer<typeof signupSchema>;


export const signupComConviteSchema = z
  .object({

    full_name: z.string().trim().min(2, "Enter your name").max(120),
    email: z.string().email("Invalid email"),
    password: z.string().min(8, "Password must have at least 8 characters"),
    password_confirm: z.string(),
  })
  .refine((v) => v.password === v.password_confirm, {
    path: ["password_confirm"],
    message: "Passwords don't match",
  });

export type SignupComConviteInput = z.infer<typeof signupComConviteSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().email("Invalid email"),
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;


export const LIMITE_DA_SENHA_EM_BYTES = 72;
export const SENHA_LONGA_DEMAIS = "Password too long: the limit is 72 bytes";

function passwordBytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export const senhaForteSchema = z
  .string()
  .min(8, "Password must have at least 8 characters")
  .regex(/[A-Za-zÀ-ÿ]/, "Password must have at least one letter")
  .regex(/[0-9]/, "Password must have at least one number")
  .regex(/[^A-Za-zÀ-ÿ0-9\s]/, "Password must have at least one symbol")
  .superRefine((value, ctx) => {
    if (passwordBytes(value) > LIMITE_DA_SENHA_EM_BYTES) {
      ctx.addIssue({ code: "custom", message: SENHA_LONGA_DEMAIS });
    }
  });

export const resetPasswordSchema = z
  .object({
    password: senhaForteSchema,
    password_confirm: z.string(),
    // Código TOTP: só exigido quando a conta tem MFA (a sessão de recovery é
    // AAL1 e o GoTrue pede AAL2 para trocar a senha). Opcional no schema;
    mfa_code: z.string().optional(),
  })
  .refine((v) => v.password === v.password_confirm, {
    path: ["password_confirm"],
    message: "Passwords don't match",
  });

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
