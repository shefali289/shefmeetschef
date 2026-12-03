"use client";
import { useEffect } from "react";
import { keepOffline } from "@/lib/pwa/register";

/** Asks the service worker to keep these Shef recipe pages offline. Renders nothing. */
export default function KeepOffline({ slugs }: { slugs: string[] }) {
  const key = slugs.join(" ");
  useEffect(() => {
    for (const slug of key.split(" ")) if (slug) void keepOffline(slug);
  }, [key]);
  return null;
}
