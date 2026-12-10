import React, { memo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MessageWithParts, Part } from "../api/types";
import { colors, space } from "../theme";

function summarizeInput(input: Record<string, unknown> | undefined) {
  if (!input) return "";
  const keys = ["description", "command", "filePath", "path", "pattern", "url", "query"];
  for (const k of keys) {
    const v = input[k];
    if (typeof v === "string" && v.trim()) return v;
  }
  return "";
}

function ToolRow({ part }: { part: Extract<Part, { type: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const st = part.state;
  const title = ("title" in st && st.title) || summarizeInput(st.input) || part.tool;
  const icon = st.status === "completed" ? "✓" : st.status === "error" ? "✕" : "…";
  const iconColor = st.status === "completed" ? colors.ok : st.status === "error" ? colors.danger : colors.warn;
  const detail = st.status === "completed" ? st.output : st.status === "error" ? st.error : JSON.stringify(st.input ?? {}, null, 2);
  return (
    <Pressable onPress={() => setOpen((o) => !o)} style={styles.tool}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: iconColor, fontWeight: "700", width: 14 }}>{icon}</Text>
        <Text style={styles.toolName}>{part.tool}</Text>
        <Text style={styles.toolTitle} numberOfLines={1}>
          {title !== part.tool ? title : ""}
        </Text>
      </View>
      {open && detail ? (
        <Text style={styles.toolDetail} selectable>
          {detail.length > 4000 ? `${detail.slice(0, 4000)}\n…` : detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

function PartView({ part }: { part: Part }) {
  switch (part.type) {
    case "text": {
      const p = part as Extract<Part, { type: "text" }>;
      if (p.synthetic || p.ignored || !p.text?.trim()) return null;
      return (
        <Text style={styles.text} selectable>
          {p.text}
        </Text>
      );
    }
    case "reasoning": {
      const p = part as Extract<Part, { type: "reasoning" }>;
      if (!p.text?.trim()) return null;
      return (
        <Text style={styles.reasoning} numberOfLines={6}>
          {p.text}
        </Text>
      );
    }
    case "tool":
      return <ToolRow part={part as Extract<Part, { type: "tool" }>} />;
    case "file": {
      const p = part as Extract<Part, { type: "file" }>;
      return <Text style={styles.file}>📎 {p.filename ?? p.mime}</Text>;
    }
    default:
      return null;
  }
}

export const MessageView = memo(function MessageView({ message }: { message: MessageWithParts }) {
  const isUser = message.info.role === "user";
  const visible = message.parts.filter((p) => p.type === "text" || p.type === "reasoning" || p.type === "tool" || p.type === "file");
  const errorText = message.info.error?.data?.message ?? (message.info.error ? message.info.error.name : null);
  if (!visible.length && !errorText) return null;
  return (
    <View style={[styles.row, isUser ? styles.userRow : null]}>
      <View style={isUser ? styles.userBubble : styles.assistant}>
        {visible.map((p) => (
          <PartView key={p.id} part={p} />
        ))}
        {errorText && errorText !== "MessageAbortedError" ? <Text style={styles.error}>{errorText}</Text> : null}
        {message.info.error?.name === "MessageAbortedError" ? <Text style={styles.stopped}>Stopped</Text> : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { paddingHorizontal: space(3), paddingVertical: space(1.5) },
  userRow: { alignItems: "flex-end" },
  userBubble: {
    backgroundColor: colors.userBubble,
    borderRadius: 16,
    paddingHorizontal: space(3.5),
    paddingVertical: space(2.5),
    maxWidth: "88%",
    gap: space(1.5),
  },
  assistant: { gap: space(2), paddingHorizontal: space(1) },
  text: { color: colors.text, fontSize: 16, lineHeight: 23 },
  reasoning: { color: colors.textDim, fontSize: 13, fontStyle: "italic", lineHeight: 19 },
  tool: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space(3),
    paddingVertical: space(2),
  },
  toolName: { color: colors.text, fontWeight: "600", fontSize: 13 },
  toolTitle: { color: colors.textDim, fontSize: 13, flex: 1 },
  toolDetail: {
    color: colors.textDim,
    fontFamily: "Menlo",
    fontSize: 11,
    marginTop: space(2),
  },
  file: { color: colors.textDim },
  error: { color: colors.danger },
  stopped: { color: colors.textDim, fontStyle: "italic" },
});
