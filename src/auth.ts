import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { findActiveUserByEmail } from "@/server/services/admin";

export const devLoginEnabled = process.env.DEV_LOGIN === "true";
if (devLoginEnabled && process.env.NODE_ENV === "production") {
  throw new Error("DEV_LOGIN must never be enabled in production");
}

const allowedDomain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "").toLowerCase().trim();

const providers: NextAuthConfig["providers"] = [
  Google({
    authorization: { params: { prompt: "select_account", ...(allowedDomain ? { hd: allowedDomain } : {}) } },
  }),
];

if (devLoginEnabled) {
  providers.push(
    Credentials({
      id: "dev",
      name: "Development login",
      credentials: { email: { label: "Email", type: "email" } },
      async authorize(creds) {
        const email = String(creds?.email ?? "");
        const user = await findActiveUserByEmail(email);
        return user ? { id: user.id, email: user.email, name: user.name } : null;
      },
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  trustHost: true,
  callbacks: {
    async signIn({ account, profile, user }) {
      if (account?.provider === "dev") return devLoginEnabled && Boolean(user?.id);
      if (account?.provider !== "google") return false;
      const email = String(profile?.email ?? "").toLowerCase();
      if (!profile?.email_verified) return false;
      if (allowedDomain && !email.endsWith("@" + allowedDomain)) return false;
      // Only people already set up as active staff can get in.
      return Boolean(await findActiveUserByEmail(email));
    },
    async jwt({ token, account, profile, user }) {
      if (account) {
        const email = String((account.provider === "google" ? profile?.email : user?.email) ?? "").toLowerCase();
        const staff = await findActiveUserByEmail(email);
        token.uid = staff?.id;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.uid) (session as unknown as { uid: string }).uid = token.uid as string;
      return session;
    },
  },
});
