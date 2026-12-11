"use client";

import { useEffect } from "react";

export function SWRegistration() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      // One worker for the whole origin: /sw.js handles offline caching AND
      // Web Push. Registering a second worker at scope "/" would replace this
      // registration and break whichever feature lost the race.
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then((registration) => {
          console.log("SW registered:", registration.scope);
        })
        .catch((error) => {
          console.warn("SW registration failed:", error);
        });
    }
  }, []);

  return null;
}
