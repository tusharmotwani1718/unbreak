"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

// Only production builds get the service worker. In `next dev` file names stay
// the same while their content changes, so cache-first would serve stale code.
const ENABLED = process.env.NODE_ENV === "production";

/** Registers /sw.js and, on every page, asks it to save that page for offline use. */
export function ServiceWorker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (!ENABLED) {
      // A worker left over from a production run would hijack dev; remove it.
      void navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister()));
      return;
    }
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  }, []);

  useEffect(() => {
    if (!ENABLED || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    void navigator.serviceWorker.ready.then((registration) => {
      if (cancelled) return;
      const assets = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(`${location.origin}/_next/static/`));
      registration.active?.postMessage({ type: "WARM", page: location.pathname, assets });
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return null;
}

/** Tell the service worker the current network mode (it decides how pages load). */
export function reportNetworkMode(mode: string) {
  navigator.serviceWorker?.controller?.postMessage({ type: "MODE", mode });
}

/** Forget saved pages (on sign-out, so the next person on this browser can't open them offline). */
export function clearSavedPages() {
  navigator.serviceWorker?.controller?.postMessage({ type: "CLEAR_PAGES" });
}
