import { useFocusEffect } from "@react-navigation/native";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { subscribeEvents } from "../api/events";
import type { Session, SessionStatus } from "../api/types";
import { Dot, Empty, ErrorBanner } from "../components/ui";
import { ScreenProps, workspaceLabel } from "../navigation";
import { useClient } from "../state/connection";
import { colors, space } from "../theme";

function timeAgo(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function SessionsScreen({ navigation, route }: ScreenProps<"Sessions">) {
  const { workspace } = route.params;
  const client = useClient();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [status, setStatus] = useState<Record<string, SessionStatus>>({});
  const [waiting, setWaiting] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [list, st, perms, qs] = await Promise.all([
        client.sessions(workspace.id),
        client.sessionStatus(workspace.id).catch(() => ({})),
        client.permissions(workspace.id).catch(() => []),
        client.questions(workspace.id).catch(() => []),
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
  }, [client, workspace.id]);

  useFocusEffect(
    useCallback(() => {
      mounted.current = true;
      load();
      let reloadTimer: ReturnType<typeof setTimeout> | null = null;
      const reloadSoon = () => {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          if (mounted.current) load(true);
        }, 400);
      };
      const sub = subscribeEvents(client, workspace.id, (event) => {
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
    }, [client, workspace.id, load]),
  );

  const newChat = useCallback(async () => {
    setCreating(true);
    try {
      const s = await client.createSession(workspace.id);
      navigation.navigate("Chat", { workspace, sessionId: s.id, title: s.title });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  }, [client, workspace, navigation]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: workspaceLabel(workspace),
      headerRight: () => (
        <Pressable hitSlop={10} onPress={newChat} disabled={creating}>
          <Text style={{ color: colors.accent, fontSize: 16, fontWeight: "600" }}>{creating ? "…" : "New"}</Text>
        </Pressable>
      ),
    });
  }, [navigation, workspace, newChat, creating]);

  useEffect(() => () => void (mounted.current = false), []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {error ? <ErrorBanner message={error} onRetry={() => load()} /> : null}
      <FlatList
        data={sessions}
        keyExtractor={(s) => s.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => load()} tintColor={colors.textDim} />}
        ListEmptyComponent={loading ? undefined : <Empty title="No chats yet" detail="Tap New to start one." />}
        renderItem={({ item }) => {
          const st = status[item.id]?.type ?? "idle";
          const needs = waiting[item.id] ?? 0;
          return (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceAlt }]}
              onPress={() => navigation.navigate("Chat", { workspace, sessionId: item.id, title: item.title })}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {item.title || "Untitled chat"}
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
    </View>
  );
}

const styles = StyleSheet.create({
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
