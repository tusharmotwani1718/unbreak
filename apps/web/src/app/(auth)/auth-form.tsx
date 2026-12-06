"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signIn, signUp, type AuthFormState } from "./actions";

const field = "h-11 rounded-xl border-border bg-input/60 px-3.5 placeholder:text-foreground/35 md:text-sm";
const label = "text-sm font-normal text-foreground/60";

export function AuthForm({ mode, next }: { mode: "login" | "signup"; next?: string }) {
  const isLogin = mode === "login";
  const [state, action, pending] = useActionState<AuthFormState, FormData>(isLogin ? signIn : signUp, {});

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 className="text-3xl font-medium tracking-tight">{isLogin ? "Welcome back" : "Create your account"}</h2>
        <p className="text-sm text-foreground/60">
          {isLogin ? "Sign in to continue to your exams." : "Student accounts only. Examiners are added by an admin."}
        </p>
      </div>

      <form action={action} className="flex flex-col gap-5">
        {next && <input type="hidden" name="next" value={next} />}
        {!isLogin && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="fullName" className={label}>
              Full name
            </Label>
            <Input id="fullName" name="fullName" autoComplete="name" placeholder="Your name" required className={field} />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="email" className={label}>
            Email address
          </Label>
          <Input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required className={field} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password" className={label}>
            Password
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete={isLogin ? "current-password" : "new-password"}
            placeholder={isLogin ? "Enter password" : "At least 6 characters"}
            required
            className={field}
          />
        </div>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        <Button type="submit" className="mt-2 h-11 w-full rounded-xl text-sm" disabled={pending}>
          {pending ? "Please wait…" : isLogin ? "Sign in" : "Create account"}
        </Button>
      </form>

      <p className="text-center text-sm text-foreground/70">
        {isLogin ? "Don’t have an account? " : "Already have an account? "}
        <Link href={isLogin ? "/signup" : "/login"} className="font-medium text-[#006239] underline-offset-4 hover:underline dark:text-primary">
          {isLogin ? "Create one" : "Sign in"}
        </Link>
      </p>
    </div>
  );
}
