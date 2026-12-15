import { schema } from "@vtj/db";
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { db } from "./db";
import { isSignupAllowed, parseAllowedEmails } from "./signup-policy";

export const APP_NAME = "Visual Trading Journal";

async function audit(action: string, userId: string | null, detail?: Record<string, unknown>) {
  try {
    await db.insert(schema.auditLog).values({ action, userId, detail });
  } catch (err) {
    console.error("Audit-Log fehlgeschlagen", err);
  }
}

// Beim `next build` werden die Module ohne Laufzeit-Umgebung geladen; ein Platzhalter
// verhindert dort Fehlermeldungen. Zur Laufzeit gilt immer BETTER_AUTH_SECRET.
const isBuild = process.env.NEXT_PHASE === "phase-production-build";

export const auth = betterAuth({
  appName: APP_NAME,
  ...(isBuild ? { secret: "build-time-placeholder-never-used-at-runtime-0f9c2e7a4b1d" } : {}),
  database: drizzleAdapter(db, { provider: "pg", schema }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    autoSignIn: true,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 30,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/two-factor/verify-totp": { window: 60, max: 5 },
      "/two-factor/verify-backup-code": { window: 60, max: 5 },
    },
  },
  advanced: {
    useSecureCookies: process.env.BETTER_AUTH_URL?.startsWith("https://") ?? false,
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          if (!isSignupAllowed(user.email, parseAllowedEmails(process.env.ALLOWED_SIGNUP_EMAILS))) {
            throw new APIError("FORBIDDEN", {
              message: "Registrierung für diese E-Mail-Adresse nicht freigegeben",
            });
          }
          return { data: user };
        },
        after: async (user) => {
          await audit("user.created", user.id);
        },
      },
    },
    session: {
      create: {
        after: async (session) => {
          await audit("session.created", session.userId, {
            ipAddress: session.ipAddress ?? null,
            userAgent: session.userAgent ?? null,
          });
        },
      },
    },
  },
  plugins: [twoFactor({ issuer: APP_NAME }), nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
