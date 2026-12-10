import React, { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { ModelRef, ProviderList } from "../api/types";
import { colors, space } from "../theme";

export function ModelPicker({
  visible,
  providers,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  providers: ProviderList | null;
  selected: ModelRef | null;
  onSelect: (m: ModelRef) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const out: { key: string; providerID: string; modelID: string; name: string; provider: string }[] = [];
    for (const p of providers?.providers ?? []) {
      for (const m of Object.values(p.models ?? {})) {
        out.push({ key: `${p.id}/${m.id}`, providerID: p.id, modelID: m.id, name: m.name || m.id, provider: p.name || p.id });
      }
    }
    const q = query.trim().toLowerCase();
    return q ? out.filter((r) => `${r.name} ${r.provider} ${r.modelID}`.toLowerCase().includes(q)) : out;
  }, [providers, query]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.header}>
          <Text style={styles.title}>Model</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={{ color: colors.accent, fontSize: 16 }}>Done</Text>
          </Pressable>
        </View>
        <TextInput
          placeholder="Search models"
          placeholderTextColor={colors.textDim}
          value={query}
          onChangeText={setQuery}
          style={styles.search}
          autoCorrect={false}
          autoCapitalize="none"
        />
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const on = selected?.providerID === item.providerID && selected?.modelID === item.modelID;
            return (
              <Pressable
                style={[styles.row, on && { backgroundColor: colors.surfaceAlt }]}
                onPress={() => {
                  onSelect({ providerID: item.providerID, modelID: item.modelID });
                  onClose();
                }}
              >
                <Text style={styles.name}>{item.name}</Text>
                <Text style={styles.provider}>{item.provider}</Text>
              </Pressable>
            );
          }}
        />
      </View>
    </Modal>
  );
}

export function modelLabel(providers: ProviderList | null, ref: ModelRef | null) {
  if (!ref) return "Default model";
  const p = providers?.providers.find((x) => x.id === ref.providerID);
  return p?.models?.[ref.modelID]?.name ?? ref.modelID;
}

export function providerLabel(providers: ProviderList | null, ref: ModelRef | null) {
  if (!ref) return "";
  return providers?.providers.find((x) => x.id === ref.providerID)?.name ?? ref.providerID;
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: space(4) },
  title: { color: colors.text, fontSize: 18, fontWeight: "700" },
  search: {
    marginHorizontal: space(4),
    marginBottom: space(2),
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: space(3),
    color: colors.text,
  },
  row: {
    paddingHorizontal: space(4),
    paddingVertical: space(3),
    borderBottomColor: colors.border,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { color: colors.text, fontSize: 15 },
  provider: { color: colors.textDim, fontSize: 12, marginTop: 2 },
});
