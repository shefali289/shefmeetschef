"use client";
import { useEffect } from "react";
import { registerServiceWorker } from "@/lib/pwa/register";

/** Registers the offline service worker once the page has loaded (production only). */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    void registerServiceWorker();
  }, []);
  return null;
}
