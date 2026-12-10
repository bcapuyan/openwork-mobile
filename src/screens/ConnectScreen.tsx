import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { normalizeBaseUrl, OpenWorkClient, OpenWorkError } from "../api/client";
import { Button, ErrorBanner, Field } from "../components/ui";
import { useConnection } from "../state/connection";
import { colors, space } from "../theme";

export function ConnectScreen() {
  const { save, connection } = useConnection();
  const [url, setUrl] = useState(connection?.baseUrl ?? "");
  const [token, setToken] = useState(connection?.token ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const conn = { baseUrl: normalizeBaseUrl(url), token: token.trim() };
      const client = new OpenWorkClient(conn);
      await client.health();
      const me = await client.whoami();
      if (me.actor?.scope === "viewer") {
        throw new OpenWorkError(403, "viewer", "This is a read-only token. Use the owner token so you can send prompts.");
      }
      await client.workspaces();
      await save(conn);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Connect to OpenWork</Text>
        <Text style={styles.subtitle}>
          Run the bridge script on your desktop (see the README). It prints the address and token to paste here.
        </Text>
        {error ? <ErrorBanner message={error} /> : null}
        <Field
          label="Desktop address"
          placeholder="http://192.168.1.20:48123"
          value={url}
          onChangeText={setUrl}
          keyboardType="url"
        />
        <Field label="Token" placeholder="Paste the token" value={token} onChangeText={setToken} secureTextEntry />
        <Button title="Connect" onPress={connect} loading={busy} disabled={!url.trim() || !token.trim()} />
        <View style={styles.help}>
          <Text style={styles.helpTitle}>Away from home?</Text>
          <Text style={styles.helpText}>
            Install Tailscale on the desktop and the phone, then use the desktop's Tailscale address (100.x.x.x) with the
            same port.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space(5), paddingTop: space(16) },
  title: { color: colors.text, fontSize: 28, fontWeight: "700", marginBottom: space(2) },
  subtitle: { color: colors.textDim, fontSize: 15, lineHeight: 21, marginBottom: space(6) },
  help: { marginTop: space(8), padding: space(4), backgroundColor: colors.surface, borderRadius: 12 },
  helpTitle: { color: colors.text, fontWeight: "600", marginBottom: space(1) },
  helpText: { color: colors.textDim, lineHeight: 20 },
});
