import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import type { UserRole } from "@unbreak/shared";
import { createAdminClient, createAuthClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
};

/** The signed-in user with their role, or null. Cached per request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const auth = await createAuthClient();
  const { data, error } = await auth.auth.getClaims();
  if (error || !data?.claims) return null;

  const { sub, email } = data.claims;
  const { data: profile } = await createAdminClient()
    .from("profiles")
    .select("full_name, role")
    .eq("id", sub)
    .single();
  if (!profile) return null;

  return { id: sub, email: email ?? "", fullName: profile.full_name, role: profile.role };
});

export function homeFor(role: UserRole) {
  return role === "admin" ? "/admin" : "/student";
}

/** Use in layouts/pages/actions: redirects unless the user has the role. */
export async function requireRole(role: UserRole): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== role) redirect(homeFor(user.role));
  return user;
}
