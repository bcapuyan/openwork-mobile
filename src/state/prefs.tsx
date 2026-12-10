import * as SecureStore from "expo-secure-store";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ModelRef } from "../api/types";

const KEY = "openwork.prefs.v1";

type Prefs = {
  /** The model new tasks run on, picked once and remembered. */
  model: ModelRef | null;
  /** Last workspace shown on the home screen. */
  workspaceId: string | null;
};

type Ctx = Prefs & {
  setModel: (m: ModelRef | null) => void;
  setWorkspaceId: (id: string | null) => void;
};

const PrefsContext = createContext<Ctx | null>(null);

export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>({ model: null, workspaceId: null });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((raw) => raw && setPrefs((p) => ({ ...p, ...JSON.parse(raw) })))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (loaded) SecureStore.setItemAsync(KEY, JSON.stringify(prefs)).catch(() => {});
  }, [prefs, loaded]);

  const setModel = useCallback((model: ModelRef | null) => setPrefs((p) => ({ ...p, model })), []);
  const setWorkspaceId = useCallback((workspaceId: string | null) => setPrefs((p) => ({ ...p, workspaceId })), []);

  if (!loaded) return null;
  return <PrefsContext.Provider value={{ ...prefs, setModel, setWorkspaceId }}>{children}</PrefsContext.Provider>;
}

export function usePrefs() {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error("usePrefs must be used inside PrefsProvider");
  return ctx;
}
