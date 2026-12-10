import * as SecureStore from "expo-secure-store";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Connection, OpenWorkClient } from "../api/client";

const KEY = "openwork.connection.v1";

type Ctx = {
  ready: boolean;
  connection: Connection | null;
  client: OpenWorkClient | null;
  save: (conn: Connection) => Promise<void>;
  forget: () => Promise<void>;
};

const ConnectionContext = createContext<Ctx | null>(null);

export function ConnectionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [connection, setConnection] = useState<Connection | null>(null);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((raw) => {
        if (raw) setConnection(JSON.parse(raw));
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const save = useCallback(async (conn: Connection) => {
    await SecureStore.setItemAsync(KEY, JSON.stringify(conn));
    setConnection(conn);
  }, []);

  const forget = useCallback(async () => {
    await SecureStore.deleteItemAsync(KEY);
    setConnection(null);
  }, []);

  const client = useMemo(() => (connection ? new OpenWorkClient(connection) : null), [connection]);

  return (
    <ConnectionContext.Provider value={{ ready, connection, client, save, forget }}>
      {children}
    </ConnectionContext.Provider>
  );
}

export function useConnection() {
  const ctx = useContext(ConnectionContext);
  if (!ctx) throw new Error("useConnection must be used inside ConnectionProvider");
  return ctx;
}

export function useClient(): OpenWorkClient {
  const { client } = useConnection();
  if (!client) throw new Error("Not connected");
  return client;
}
