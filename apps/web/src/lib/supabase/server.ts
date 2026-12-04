import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@unbreak/shared";
import { env } from "@/lib/env";

/**
 * Auth client: carries the signed-in user's session in cookies. Use it for
 * sign-in/up/out and to find out who the user is, not for reading tables.
 */
export async function createAuthClient() {
  const cookieStore = await cookies();
  return createServerClient<Database>(env.supabaseUrl, env.supabasePublishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component, where cookies are read-only. The
          // proxy refreshes the session on every request, so this is safe to ignore.
        }
      },
    },
  });
}

/**
 * Admin (service-role) client: bypasses RLS. Every table has RLS on with no
 * policies, so this is the only way to read or write data, and it only exists
 * on the server. Always check the user (see lib/auth.ts) before using it.
 */
export function createAdminClient() {
  return createClient<Database>(env.supabaseUrl, env.supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
