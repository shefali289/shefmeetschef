"use client";
import { useEffect } from "react";
import { clearOfflineCache } from "@/lib/pwa/register";

/** Empties the offline cache when the page loads (after the account is deleted). Renders nothing. */
export default function ClearOfflineCache() {
  useEffect(() => {
    void clearOfflineCache();
  }, []);
  return null;
}
