import type { Metadata } from "next";
import { Outfit } from "next/font/google";
import { ServiceWorker } from "@/components/service-worker";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const fontSans = Outfit({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "Unbreak",
  description: "Offline-first exams that keep working through bad networks.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
    >
      <body className={`${fontSans.variable} antialiased`}>
        {children}
        <Toaster />
        <ServiceWorker />
      </body>
    </html>
  );
}
