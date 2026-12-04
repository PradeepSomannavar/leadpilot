import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { timingSafeStringEqual, authorizeCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";

describe("cron-auth", () => {
  describe("timingSafeStringEqual", () => {
    it("returns true for identical strings", () => {
      expect(timingSafeStringEqual("segredo_ultra_secreto_123", "segredo_ultra_secreto_123")).toBe(true);
    });

    it("returns false for different strings with the same length", () => {
      expect(timingSafeStringEqual("segredo_1", "segredo_2")).toBe(false);
    });

    it("returns false for strings with different lengths without throwing an exception", () => {
      expect(timingSafeStringEqual("curto", "longo_com_muitos_caracteres")).toBe(false);
    });

    it("returns false when either is empty", () => {
      expect(timingSafeStringEqual("", "algo")).toBe(false);
      expect(timingSafeStringEqual("algo", "")).toBe(false);
      expect(timingSafeStringEqual("", "")).toBe(false);
    });
  });

  describe("autorizaCron", () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it("reject request without authorization headers", () => {
      const req = new NextRequest("http://localhost/api/v1/cron/data-retention");
      expect(authorizeCron(req)).toBe(false);
    });

    it("reject request with incorrect Bearer", () => {
      const req = new NextRequest("http://localhost/api/v1/cron/data-retention", {
        headers: {
          authorization: "Bearer token_invalido_total",
        },
      });
      expect(authorizeCron(req)).toBe(false);
    });

    it("reject request with incorrect x-cron-secret", () => {
      const req = new NextRequest("http://localhost/api/v1/cron/routing-worker", {
        headers: {
          "x-cron-secret": "segredo_errado",
        },
      });
      expect(authorizeCron(req)).toBe(false);
    });

    it("accepts request with Bearer equal to INTERNAL_CRON_SECRET", () => {

      const original = env.INTERNAL_CRON_SECRET;
      try {
        (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = "segredo_cron_teste_123";
        const req = new NextRequest("http://localhost/api/v1/cron/data-retention", {
          headers: {
            authorization: "Bearer segredo_cron_teste_123",
          },
        });
        expect(authorizeCron(req)).toBe(true);
      } finally {
        (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = original;
      }
    });

    it("accepts request with x-cron-secret equal to INTERNAL_SECRET", () => {
      const original = env.INTERNAL_SECRET;
      try {
        (env as { INTERNAL_SECRET?: string }).INTERNAL_SECRET = "segredo_interno_teste_456";
        const req = new NextRequest("http://localhost/api/v1/cron/routing-worker", {
          headers: {
            "x-cron-secret": "segredo_interno_teste_456",
          },
        });
        expect(authorizeCron(req)).toBe(true);
      } finally {
        (env as { INTERNAL_SECRET?: string }).INTERNAL_SECRET = original;
      }
    });

    it("operates fail-closed if both secrets are empty in the environment", () => {
      const origCron = env.INTERNAL_CRON_SECRET;
      const origInternal = env.INTERNAL_SECRET;
      try {
        (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = "";
        (env as { INTERNAL_SECRET?: string }).INTERNAL_SECRET = "";

        const req = new NextRequest("http://localhost/api/v1/cron/data-retention", {
          headers: {
            authorization: "Bearer qualquer_coisa",
            "x-cron-secret": "qualquer_coisa",
          },
        });
        expect(authorizeCron(req)).toBe(false);
      } finally {
        (env as { INTERNAL_CRON_SECRET?: string }).INTERNAL_CRON_SECRET = origCron;
        (env as { INTERNAL_SECRET?: string }).INTERNAL_SECRET = origInternal;
      }
    });
  });
});
