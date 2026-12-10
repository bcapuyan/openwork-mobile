import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { subscribeEvents } from "../api/events";
import type { ProviderList, Session, SessionStatus, Workspace } from "../api/types";
import { ModelPicker, modelLabel, providerLabel } from "../components/ModelPicker";
import { Dot, Empty, ErrorBanner } from "../components/ui";
import { ScreenProps, workspaceLabel } from "../navigation";
import { useClient, useConnection } from "../state/connection";
import { usePrefs } from "../state/prefs";
import { colors, space } from "../theme";

export function timeAgo(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Home: the phone version of OpenWork's sidebar + "new task" view. Pick a workspace and a model, start a task. */
export function HomeScreen({ navigation }: ScreenProps<"Home">) {
  const client = useClient();
  const { forget, connection } = useConnection();
  const prefs = usePrefs();
  const insets = useSafeAreaInsets();

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [wsOpen, setWsOpen] = useState(false);
  const [providers, setProviders] = useState<ProviderList | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [starting, setStarting] = useState(false);

  const [sessions, setSessions] = useState<Session[]>([]);
  const [status, setStatus] = useState<Record<string, SessionStatus>>({});
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const workspace = useMemo(
    () => workspaces.find((w) => w.id === prefs.workspaceId) ?? workspaces[0] ?? null,
    [workspaces, prefs.workspaceId],
  );
  const workspaceId = workspace?.id ?? null;

  const loadWorkspaces = useCallback(async () => {
    try {
      const list = await client.workspaces();
      const items = list.items ?? [];
      setWorkspaces(items);
      if (!items.some((w) => w.id === prefs.workspaceId)) {
        prefs.setWorkspaceId(list.activeId && items.some((w) => w.id === list.activeId) ? list.activeId : items[0]?.id ?? null);
      }
      if (!items.length) setLoading(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    if (!workspaceId) return;
    setProviders(null);
    client.providers(workspaceId).then(setProviders).catch(() => {});
  }, [client, workspaceId]);

  // First run: start on the desktop's default model so there is always something selected.
  useEffect(() => {
    if (prefs.model || !providers) return;
    const firstProvider = providers.providers[0];
    const def = providers.default ?? {};
    const pid = Object.keys(def).find((k) => providers.providers.some((p) => p.id === k)) ?? firstProvider?.id;
    const mid = pid ? def[pid] ?? Object.keys(providers.providers.find((p) => p.id === pid)?.models ?? {})[0] : undefined;
    if (pid && mid) prefs.setModel({ providerID: pid, modelID: mid });
  }, [providers, prefs]);

  const load = useCallback(
    async (quiet = false) => {
      if (!workspaceId) return;
      if (!quiet) setLoading(true);
      setError(null);
      try {
        const [list, st, perms, qs] = await Promise.all([
          client.sessions(workspaceId),
          client.sessionStatus(workspaceId).catch(() => ({})),
          client.permissions(workspaceId).catch(() => []),
          client.questions(workspaceId).catch(() => []),
        ]);
        if (!mounted.current) return;
        setSessions(list);
        setStatus(st);
        const counts: Record<string, number> = {};
        for (const r of [...perms, ...qs]) counts[r.sessionID] = (counts[r.sessionID] ?? 0) + 1;
        setWaiting(counts);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [client, workspaceId],
  );

  useFocusEffect(
    useCallback(() => {
      mounted.current = true;
      if (!workspaceId) return;
      load();
      let reloadTimer: ReturnType<typeof setTimeout> | null = null;
      const reloadSoon = () => {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          if (mounted.current) load(true);
        }, 400);
      };
      const sub = subscribeEvents(client, workspaceId!, (event) => {
        const p = event.properties ?? {};
        switch (event.type) {
          // ---- engine v2 ----
          case "session.execution.started":
            setStatus((prev) => ({ ...prev, [p.sessionID]: { type: "busy" } }));
            return;
          case "session.execution.succeeded":
          case "session.execution.failed":
          case "session.execution.interrupted":
            setStatus((prev) => ({ ...prev, [p.sessionID]: { type: "idle" } }));
            reloadSoon();
            return;
          case "session.renamed":
          case "session.archived":
          case "session.unarchived":
          case "session.moved":
          case "session.forked":
          case "form.created":
          case "form.replied":
          case "form.cancelled":
            reloadSoon();
            return;
        }
        if (p.info === undefined && (event.type === "session.created" || event.type === "session.deleted" || event.type.startsWith("permission."))) {
          // v2 sends these without the v1 payload shape
          reloadSoon();
          return;
        }
        switch (event.type) {
          case "session.status":
            setStatus((prev) => ({ ...prev, [p.sessionID]: p.status }));
            break;
          case "session.idle":
            setStatus((prev) => ({ ...prev, [p.sessionID]: { type: "idle" } }));
            break;
          case "session.created":
          case "session.updated": {
            const info: Session | undefined = p.info;
            if (!info || info.parentID) break;
            setSessions((prev) => {
              const rest = prev.filter((s) => s.id !== info.id);
              if (info.time?.archived) return rest;
              return [info, ...rest].sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0));
            });
            break;
          }
          case "session.deleted":
            setSessions((prev) => prev.filter((s) => s.id !== (p.info?.id ?? p.sessionID)));
            break;
          case "permission.asked":
          case "question.asked":
            setWaiting((prev) => ({ ...prev, [p.sessionID]: (prev[p.sessionID] ?? 0) + 1 }));
            break;
          case "permission.replied":
          case "question.replied":
          case "question.rejected":
            setWaiting((prev) => ({ ...prev, [p.sessionID]: Math.max(0, (prev[p.sessionID] ?? 1) - 1) }));
            break;
        }
      });
      return () => {
        mounted.current = false;
        if (reloadTimer) clearTimeout(reloadTimer);
        sub.close();
      };
    }, [client, workspaceId, load]),
  );

  const start = useCallback(async () => {
    if (!workspace) return;
    const text = draft.trim();
    setStarting(true);
    setError(null);
    try {
      const s = await client.createSession(workspace.id, undefined, prefs.model);
      if (text) await client.prompt(workspace.id, s.id, text, prefs.model);
      setDraft("");
      navigation.navigate("Chat", { workspace, sessionId: s.id, title: s.title });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  }, [client, workspace, draft, prefs.model, navigation]);

  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);

  useEffect(() => () => void (mounted.current = false), []);

  const menu = () =>
    Alert.alert("OpenWork", `Connected to ${connection?.baseUrl}`, [
      { text: "Close", style: "cancel" },
      { text: "Disconnect", style: "destructive", onPress: () => forget() },
    ]);

  const header = (
    <View>
      <View style={styles.topBar}>
        <View style={styles.brand}>
          <View style={styles.logo}>
            <Text style={styles.logoText}>O</Text>
          </View>
          <Text style={styles.brandText}>OpenWork</Text>
        </View>
        <Pressable onPress={menu} hitSlop={10}>
          <Text style={styles.menu}>•••</Text>
        </Pressable>
      </View>

      <Pressable style={styles.wsChip} onPress={() => setWsOpen(true)}>
        <Text style={styles.label}>Workspace</Text>
        <Text style={styles.wsName} numberOfLines={1}>
          {workspace ? workspaceLabel(workspace) : "No workspace"} ▾
        </Text>
      </Pressable>

      <Pressable style={styles.modelCard} onPress={() => setPickerOpen(true)}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Model</Text>
          <Text style={styles.modelName} numberOfLines={1}>
            {providers || prefs.model ? modelLabel(providers, prefs.model) : "Loading models…"}
          </Text>
          {prefs.model ? <Text style={styles.modelProvider}>{providerLabel(providers, prefs.model)}</Text> : null}
        </View>
        <Text style={styles.change}>Change</Text>
      </Pressable>

      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          placeholder="What do you want OpenWork to do?"
          placeholderTextColor={colors.textDim}
          value={draft}
          onChangeText={setDraft}
          multiline
        />
        <Pressable
          style={({ pressed }) => [styles.startBtn, (!workspace || starting) && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
          onPress={start}
          disabled={!workspace || starting}
        >
          {starting ? (
            <ActivityIndicator color={colors.accentText} />
          ) : (
            <Text style={styles.startText}>{draft.trim() ? "Start task" : "New chat"}</Text>
          )}
        </Pressable>
      </View>

      {error ? <ErrorBanner message={error} onRetry={() => (workspaces.length ? load() : loadWorkspaces())} /> : null}
      <Text style={styles.section}>Recent</Text>
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <FlatList
        data={sessions}
        keyExtractor={(s) => s.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: insets.bottom + space(6) }}
        refreshControl={<RefreshControl refreshing={loading && !!workspaceId} onRefresh={() => { loadWorkspaces(); load(); }} tintColor={colors.textDim} />}
        ListEmptyComponent={
          loading ? undefined : workspaces.length ? (
            <Empty title="No tasks yet" detail="Type above and tap Start task." />
          ) : (
            <Empty title="No workspaces" detail="Add a workspace in OpenWork on your desktop first." />
          )
        }
        renderItem={({ item }) => {
          const st = status[item.id]?.type ?? "idle";
          const needs = waiting[item.id] ?? 0;
          return (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceAlt }]}
              onPress={() => workspace && navigation.navigate("Chat", { workspace, sessionId: item.id, title: item.title })}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {item.title || "Untitled task"}
                </Text>
                <Text style={styles.meta}>{timeAgo(item.time?.updated ?? item.time?.created ?? Date.now())}</Text>
              </View>
              {needs > 0 ? (
                <Text style={styles.needs}>Needs you</Text>
              ) : st !== "idle" ? (
                <View style={styles.statusWrap}>
                  <Dot color={st === "retry" ? colors.warn : colors.ok} />
                  <Text style={styles.status}>{st === "retry" ? "Retrying" : "Working"}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />

      <ModelPicker
        visible={pickerOpen}
        providers={providers}
        selected={prefs.model}
        onSelect={prefs.setModel}
        onClose={() => setPickerOpen(false)}
      />

      <Modal visible={wsOpen} transparent animationType="fade" onRequestClose={() => setWsOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setWsOpen(false)}>
          <View style={styles.wsSheet}>
            <Text style={[styles.section, { marginTop: 0 }]}>Workspaces</Text>
            {workspaces.map((w) => (
              <Pressable
                key={w.id}
                style={[styles.wsRow, w.id === workspaceId && { backgroundColor: colors.surfaceAlt }]}
                onPress={() => {
                  prefs.setWorkspaceId(w.id);
                  setSessions([]);
                  setWsOpen(false);
                }}
              >
                <Text style={styles.title}>{workspaceLabel(w)}</Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {w.path}
                </Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: space(4), paddingVertical: space(3) },
  brand: { flexDirection: "row", alignItems: "center", gap: space(2) },
  logo: { width: 28, height: 28, borderRadius: 8, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" },
  logoText: { color: colors.bg, fontWeight: "900", fontSize: 16 },
  brandText: { color: colors.text, fontSize: 20, fontWeight: "700" },
  menu: { color: colors.textDim, fontSize: 18, letterSpacing: 1 },
  label: { color: colors.textDim, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: 2 },
  wsChip: { marginHorizontal: space(4), marginBottom: space(3) },
  wsName: { color: colors.text, fontSize: 16, fontWeight: "600" },
  modelCard: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: space(4),
    padding: space(4),
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    marginBottom: space(3),
  },
  modelName: { color: colors.text, fontSize: 18, fontWeight: "700" },
  modelProvider: { color: colors.textDim, fontSize: 13, marginTop: 2 },
  change: { color: colors.accent, fontSize: 15, fontWeight: "600" },
  composer: {
    marginHorizontal: space(4),
    padding: space(3),
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    gap: space(3),
  },
  input: { color: colors.text, fontSize: 16, minHeight: 72, maxHeight: 180, textAlignVertical: "top" },
  startBtn: { backgroundColor: colors.accent, borderRadius: 10, paddingVertical: space(3), alignItems: "center" },
  startText: { color: colors.accentText, fontWeight: "700", fontSize: 16 },
  section: { color: colors.textDim, fontSize: 13, fontWeight: "600", marginTop: space(6), marginBottom: space(1), marginHorizontal: space(4) },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: space(6) },
  wsSheet: { backgroundColor: colors.surface, borderRadius: 14, paddingVertical: space(4) },
  wsRow: { paddingHorizontal: space(4), paddingVertical: space(3) },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space(4),
    paddingVertical: space(3.5),
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: space(3),
  },
  title: { color: colors.text, fontSize: 16, fontWeight: "500" },
  meta: { color: colors.textDim, fontSize: 12, marginTop: 3 },
  statusWrap: { flexDirection: "row", alignItems: "center", gap: 6 },
  status: { color: colors.textDim, fontSize: 12 },
  needs: {
    color: colors.accentText,
    backgroundColor: colors.warn,
    fontSize: 12,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    overflow: "hidden",
  },
});
