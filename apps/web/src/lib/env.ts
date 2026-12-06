import "server-only";

// Server-only config. None of these are NEXT_PUBLIC_, so they never reach the
// browser: the browser only ever talks to our Next.js server.
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var ${name} (see apps/web/.env.example)`);
  return value;
}

export const env = {
  supabaseUrl: required("SUPABASE_URL"),
  supabasePublishableKey: required("SUPABASE_PUBLISHABLE_KEY"),
  supabaseSecretKey: required("SUPABASE_SECRET_KEY"),
  /** Derives each student's section keys (step 7). Changing it invalidates downloaded lobbies. */
  bundleKeySecret: required("BUNDLE_KEY_SECRET"),
};
