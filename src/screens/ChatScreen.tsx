import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ModelRef, ProviderList } from "../api/types";
import { MessageView } from "../components/MessageView";
import { ModelPicker, modelLabel } from "../components/ModelPicker";
import { PermissionCard, QuestionCard } from "../components/RequestCards";
import { Dot, ErrorBanner } from "../components/ui";
import { ScreenProps } from "../navigation";
import { useClient } from "../state/connection";
import { usePrefs } from "../state/prefs";
import { useSession } from "../state/useSession";
import { colors, space } from "../theme";

export function ChatScreen({ navigation, route }: ScreenProps<"Chat">) {
  const { workspace, sessionId } = route.params;
  const client = useClient();
  const insets = useSafeAreaInsets();
  const s = useSession(client, workspace.id, sessionId);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderList | null>(null);
  const prefs = usePrefs();
  const [model, setModel] = useState<ModelRef | null>(prefs.model);
  // Start on the model picked on the phone; only follow the desktop's model when none is picked.
  const [modelTouched, setModelTouched] = useState(!!prefs.model);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    client.providers(workspace.id).then(setProviders).catch(() => {});
  }, [client, workspace.id]);

  // Follow the model the desktop last used in this chat, until the user picks one here.
  useEffect(() => {
    if (modelTouched) return;
    for (let i = s.messages.length - 1; i >= 0; i--) {
      const info = s.messages[i].info;
      if (info.role === "user" && info.model) return setModel(info.model);
      if (info.role === "assistant" && info.providerID && info.modelID)
        return setModel({ providerID: info.providerID, modelID: info.modelID });
    }
    if (s.session?.model) setModel({ providerID: s.session.model.providerID, modelID: s.session.model.id });
  }, [s.messages, s.session, modelTouched]);

  useLayoutEffect(() => {
    navigation.setOptions({ title: s.session?.title || route.params.title || "Chat" });
  }, [navigation, s.session?.title, route.params.title]);

  const busy = s.status.type !== "idle";
  const reversed = useMemo(() => [...s.messages].reverse(), [s.messages]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setActionError(null);
    try {
      await client.prompt(workspace.id, sessionId, text, model);
      setDraft("");
      s.setStatus({ type: "busy" });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    setStopping(true);
    try {
      await client.abort(workspace.id, sessionId);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  };

  const guard = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
    >
      {s.stream === "reconnecting" ? (
        <View style={styles.reconnect}>
          <Dot color={colors.warn} />
          <Text style={{ color: colors.textDim, fontSize: 12 }}>Reconnecting to desktop…</Text>
        </View>
      ) : null}
      {s.error ? <ErrorBanner message={s.error} onRetry={s.reload} /> : null}
      {s.loading ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <ActivityIndicator color={colors.textDim} />
        </View>
      ) : (
        <FlatList
          inverted
          data={reversed}
          keyExtractor={(m) => m.info.id}
          renderItem={({ item }) => <MessageView message={item} />}
          contentContainerStyle={{ paddingVertical: space(3) }}
          keyboardDismissMode="interactive"
          ListHeaderComponent={
            <View>
              {busy ? (
                <View style={styles.working}>
                  <ActivityIndicator size="small" color={colors.textDim} />
                  <Text style={{ color: colors.textDim }}>
                    {s.status.type === "retry" ? `Retrying: ${s.status.message}` : "Working…"}
                  </Text>
                </View>
              ) : null}
              {s.questions.map((q) => (
                <QuestionCard
                  key={q.id}
                  request={q}
                  onAnswer={(answers) =>
                    guard(async () => {
                      await client.replyQuestion(workspace.id, q, answers);
                      s.dropQuestion(q.id);
                    })
                  }
                  onDismiss={() =>
                    guard(async () => {
                      await client.rejectQuestion(workspace.id, q);
                      s.dropQuestion(q.id);
                    })
                  }
                />
              ))}
              {s.permissions.map((p) => (
                <PermissionCard
                  key={p.id}
                  request={p}
                  onReply={(reply) =>
                    guard(async () => {
                      await client.replyPermission(workspace.id, p, reply);
                      s.dropPermission(p.id);
                    })
                  }
                />
              ))}
            </View>
          }
        />
      )}
      {actionError ? <ErrorBanner message={actionError} onRetry={() => setActionError(null)} /> : null}
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, space(3)) }]}>
        <Pressable onPress={() => setPickerOpen(true)} style={styles.modelChip} hitSlop={6}>
          <Text style={styles.modelText} numberOfLines={1}>
            {modelLabel(providers, model)} ▾
          </Text>
        </Pressable>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder={busy ? "Add a follow-up…" : "Ask OpenWork…"}
            placeholderTextColor={colors.textDim}
            value={draft}
            onChangeText={setDraft}
            multiline
          />
          {busy && !draft.trim() ? (
            <Pressable onPress={stop} disabled={stopping} style={[styles.sendBtn, { backgroundColor: colors.danger }]}>
              {stopping ? <ActivityIndicator color={colors.accentText} /> : <Text style={styles.sendIcon}>■</Text>}
            </Pressable>
          ) : (
            <Pressable
              onPress={send}
              disabled={sending || !draft.trim()}
              style={[styles.sendBtn, { opacity: draft.trim() ? 1 : 0.4 }]}
            >
              {sending ? <ActivityIndicator color={colors.accentText} /> : <Text style={styles.sendIcon}>↑</Text>}
            </Pressable>
          )}
        </View>
      </View>
      <ModelPicker
        visible={pickerOpen}
        providers={providers}
        selected={model}
        onSelect={(m) => {
          setModel(m);
          setModelTouched(true);
          prefs.setModel(m);
        }}
        onClose={() => setPickerOpen(false)}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  reconnect: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    justifyContent: "center",
    paddingVertical: space(1.5),
    backgroundColor: colors.surface,
  },
  working: { flexDirection: "row", alignItems: "center", gap: space(2), paddingHorizontal: space(4), paddingVertical: space(2) },
  composer: {
    borderTopColor: colors.border,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space(3),
    paddingTop: space(2),
    backgroundColor: colors.bg,
  },
  modelChip: {
    alignSelf: "flex-start",
    paddingVertical: space(1),
    paddingHorizontal: space(3),
    marginBottom: space(2),
    maxWidth: "85%",
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
  },
  modelText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: space(2) },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 20,
    paddingHorizontal: space(4),
    paddingTop: space(2.5),
    paddingBottom: space(2.5),
    color: colors.text,
    fontSize: 16,
    maxHeight: 160,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  sendIcon: { color: colors.accentText, fontSize: 18, fontWeight: "800" },
});
