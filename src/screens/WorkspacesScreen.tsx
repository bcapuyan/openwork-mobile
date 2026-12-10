import React, { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import type { Workspace } from "../api/types";
import { Empty, ErrorBanner } from "../components/ui";
import { ScreenProps, workspaceLabel } from "../navigation";
import { useClient, useConnection } from "../state/connection";
import { colors, space } from "../theme";

export function WorkspacesScreen({ navigation }: ScreenProps<"Workspaces">) {
  const client = useClient();
  const { forget, connection } = useConnection();
  const [items, setItems] = useState<Workspace[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await client.workspaces();
      setItems(list.items ?? []);
      setActiveId(list.activeId ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    load();
  }, [load]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable
          hitSlop={10}
          onPress={() =>
            Alert.alert("Disconnect?", `Forget ${connection?.baseUrl}?`, [
              { text: "Cancel", style: "cancel" },
              { text: "Disconnect", style: "destructive", onPress: () => forget() },
            ])
          }
        >
          <Text style={{ color: colors.accent, fontSize: 16 }}>Disconnect</Text>
        </Pressable>
      ),
    });
  }, [navigation, forget, connection]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      <FlatList
        data={items}
        keyExtractor={(w) => w.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.textDim} />}
        ListEmptyComponent={
          loading ? undefined : <Empty title="No workspaces" detail="Add a workspace in OpenWork on your desktop first." />
        }
        renderItem={({ item }) => (
          <Pressable
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceAlt }]}
            onPress={() => navigation.navigate("Sessions", { workspace: item })}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{workspaceLabel(item)}</Text>
              <Text style={styles.path} numberOfLines={1}>
                {item.path}
              </Text>
            </View>
            {item.id === activeId ? <Text style={styles.badge}>Active</Text> : null}
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space(4),
    paddingVertical: space(4),
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: space(3),
  },
  name: { color: colors.text, fontSize: 17, fontWeight: "600" },
  path: { color: colors.textDim, fontSize: 13, marginTop: 2 },
  badge: { color: colors.ok, fontSize: 12, fontWeight: "600" },
  chevron: { color: colors.textDim, fontSize: 24 },
});
