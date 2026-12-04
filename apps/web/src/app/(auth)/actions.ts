"use server";

import { redirect } from "next/navigation";
import { createAdminClient, createAuthClient } from "@/lib/supabase/server";
import { homeFor } from "@/lib/auth";

export type AuthFormState = { error?: string };

function safeNext(next: FormDataEntryValue | null): string | null {
  // Only allow same-site relative paths, so ?next= can't redirect off-site.
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

export async function signIn(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Email and password are required." };

  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { error: error?.message ?? "Could not sign in." };

  const { data: profile } = await createAdminClient()
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .single();

  redirect(safeNext(formData.get("next")) ?? homeFor(profile?.role ?? "student"));
}

export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const fullName = String(formData.get("fullName") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!fullName || !email || !password) return { error: "All fields are required." };
  if (password.length < 6) return { error: "Password must be at least 6 characters." };

  // Self sign-ups are always students (the DB trigger only grants admin via
  // app_metadata, which a client can't set).
  const supabase = await createAuthClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  });
  if (error) return { error: error.message };

  redirect("/student");
}

export async function signOut() {
  const supabase = await createAuthClient();
  await supabase.auth.signOut();
  redirect("/login");
}
