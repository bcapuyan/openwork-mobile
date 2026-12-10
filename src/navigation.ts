import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { Workspace } from "./api/types";

export type RootStackParamList = {
  Connect: undefined;
  Workspaces: undefined;
  Sessions: { workspace: Workspace };
  Chat: { workspace: Workspace; sessionId: string; title?: string };
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;

export function workspaceLabel(w: Workspace) {
  return w.displayName?.trim() || w.name || w.path.split(/[\\/]/).filter(Boolean).pop() || w.id;
}
