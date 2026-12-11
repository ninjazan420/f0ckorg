"use client";

import { createContext, useContext, useEffect, useState } from "react";
import {
  SETTINGS_EVENT,
  readStoredSettings,
} from "@/hooks/useSettings";

type Theme = "light" | "dark";

type ThemeContextType = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function applyThemeClass(theme: Theme) {
  try {
    document.documentElement.classList.toggle("dark", theme === "dark");
  } catch {
    /* SSR/no-DOM */
  }
}

function themeFromSettings(): Theme {
  return readStoredSettings().darkTheme === false ? "light" : "dark";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Lazy init aus derselben Quelle wie useSettings → kein Theme-Flash,
  // keine zweite Wahrheit.
  const [theme, setThemeState] = useState<Theme>("dark");

  useEffect(() => {
    // Sync from localStorage after hydration to avoid mismatch
    const stored = themeFromSettings();
    setThemeState(stored);
    applyThemeClass(stored);

    // Live-Sync: Settings-Seite, andere Tabs, useSettings-Schreibstellen.
    const sync = () => {
      const next = themeFromSettings();
      setThemeState((prev) => {
        if (prev !== next) applyThemeClass(next);
        return next;
      });
    };
    window.addEventListener("storage", sync);
    window.addEventListener(SETTINGS_EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(SETTINGS_EVENT, sync);
    };
  }, []);

  const persistTheme = (newTheme: Theme) => {
    try {
      document.cookie = `theme=${newTheme}; path=/; max-age=31536000; SameSite=Lax`;
    } catch {
      /* cookie persistence is best-effort */
    }
  };

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
    try {
      const raw = localStorage.getItem("settings");
      const parsedSettings = raw ? JSON.parse(raw) : {};
      localStorage.setItem(
        "settings",
        JSON.stringify({
          ...parsedSettings,
          darkTheme: newTheme === "dark",
        }),
      );
    } catch {
      /* storage is best-effort */
    }
    applyThemeClass(newTheme);
    persistTheme(newTheme);
    // useSettings-Instanzen sofort mitziehen (gleiche Tab braucht Events).
    try {
      window.dispatchEvent(new CustomEvent(SETTINGS_EVENT));
    } catch {
      /* noop */
    }
  };

  const toggleTheme = () => {
    setTheme(theme === "light" ? "dark" : "light");
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
};
