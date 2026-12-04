import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  if (user) redirect(homeFor(user.role));

  return <main className="flex flex-1 items-center justify-center p-4">{children}</main>;
}
