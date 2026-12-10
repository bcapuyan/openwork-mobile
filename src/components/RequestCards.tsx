import React, { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { PermissionRequest, QuestionRequest } from "../api/types";
import { colors, space } from "../theme";
import { Button } from "./ui";

function describePermission(p: PermissionRequest) {
  const meta = p.metadata ?? {};
  const cmd = typeof meta.command === "string" ? meta.command : null;
  const file = typeof meta.filepath === "string" ? meta.filepath : typeof meta.filePath === "string" ? meta.filePath : null;
  return cmd ?? file ?? p.patterns.join(", ");
}

export function PermissionCard({
  request,
  onReply,
}: {
  request: PermissionRequest;
  onReply: (reply: "once" | "always" | "reject") => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (reply: "once" | "always" | "reject") => {
    setBusy(reply);
    try {
      await onReply(reply);
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={styles.card}>
      <Text style={styles.kicker}>Permission needed</Text>
      <Text style={styles.title}>{request.permission}</Text>
      <Text style={styles.detail} selectable numberOfLines={8}>
        {describePermission(request)}
      </Text>
      <View style={styles.actions}>
        <Button title="Deny" kind="secondary" onPress={() => act("reject")} loading={busy === "reject"} style={{ flex: 1 }} />
        <Button title="Allow once" onPress={() => act("once")} loading={busy === "once"} style={{ flex: 1 }} />
      </View>
      {request.always?.length ? (
        <Pressable onPress={() => act("always")} disabled={!!busy} style={{ marginTop: space(2), alignSelf: "center" }}>
          <Text style={{ color: colors.accent }}>{busy === "always" ? "…" : "Always allow"}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function QuestionCard({
  request,
  onAnswer,
  onDismiss,
}: {
  request: QuestionRequest;
  onAnswer: (answers: string[][]) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const [picked, setPicked] = useState<string[][]>(request.questions.map(() => []));
  const [custom, setCustom] = useState<string[]>(request.questions.map(() => ""));
  const [busy, setBusy] = useState(false);

  const toggle = (qi: number, label: string, multiple?: boolean) => {
    setPicked((prev) =>
      prev.map((sel, i) => {
        if (i !== qi) return sel;
        if (multiple) return sel.includes(label) ? sel.filter((l) => l !== label) : [...sel, label];
        return [label];
      }),
    );
  };

  const submit = async () => {
    setBusy(true);
    try {
      await onAnswer(picked.map((sel, i) => (custom[i].trim() ? [...sel, custom[i].trim()] : sel)));
    } finally {
      setBusy(false);
    }
  };

  const ready = picked.every((sel, i) => sel.length > 0 || custom[i].trim());

  return (
    <View style={styles.card}>
      <Text style={styles.kicker}>Question</Text>
      {request.questions.map((q, qi) => (
        <View key={qi} style={{ marginBottom: space(3) }}>
          <Text style={styles.title}>{q.question}</Text>
          {q.options.map((o) => {
            const on = picked[qi].includes(o.label);
            return (
              <Pressable key={o.label} onPress={() => toggle(qi, o.label, q.multiple)} style={[styles.option, on && styles.optionOn]}>
                <Text style={{ color: colors.text, fontWeight: "600" }}>{o.label}</Text>
                {o.description ? <Text style={{ color: colors.textDim, fontSize: 13 }}>{o.description}</Text> : null}
              </Pressable>
            );
          })}
          {q.custom !== false ? (
            <TextInput
              placeholder="Or type your own answer"
              placeholderTextColor={colors.textDim}
              value={custom[qi]}
              onChangeText={(t) => setCustom((prev) => prev.map((c, i) => (i === qi ? t : c)))}
              style={styles.input}
            />
          ) : null}
        </View>
      ))}
      <View style={styles.actions}>
        <Button title="Dismiss" kind="secondary" onPress={onDismiss} style={{ flex: 1 }} />
        <Button title="Send" onPress={submit} loading={busy} disabled={!ready} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: 14,
    padding: space(4),
    marginHorizontal: space(3),
    marginVertical: space(2),
  },
  kicker: { color: colors.warn, fontSize: 12, fontWeight: "700", textTransform: "uppercase", marginBottom: space(1) },
  title: { color: colors.text, fontSize: 16, fontWeight: "600", marginBottom: space(2) },
  detail: { color: colors.textDim, fontFamily: "Menlo", fontSize: 12, marginBottom: space(3) },
  actions: { flexDirection: "row", gap: space(3) },
  option: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: space(3),
    marginBottom: space(2),
  },
  optionOn: { borderColor: colors.accent, backgroundColor: colors.surfaceAlt },
  input: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: space(3),
    color: colors.text,
  },
});
