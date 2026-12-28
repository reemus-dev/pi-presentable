import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  getKeybindings,
  type KeybindingsConfig,
  type KeyId,
  matchesKey,
  parseKey,
} from "@earendil-works/pi-tui";
import {keyHint} from "../theme/hints.js";

function matches(data: string, keys: KeyId | KeyId[] | undefined) {
  if (keys === undefined) return false;
  return Array.isArray(keys)
    ? keys.some((key) => matchesKey(data, key))
    : matchesKey(data, keys);
}

// Pi keeps extension IDs in user bindings but only resolves its own actions.
// Read them at use time because /reload replaces them after session_start.
export function conversationAction(
  data: string,
  hasEntries: boolean,
  inspectKey?: string,
) {
  const user = getKeybindings().getUserBindings();
  if (matches(data, user["presentable.search.toggle"])) return "toggleSearch";
  if (matches(data, user["presentable.expandAll"])) return "expandAll";
  if (matches(data, user["presentable.latest"])) return "latest";
  if (!hasEntries) return;

  const toggle = user["presentable.inspection.toggle"];
  const shouldToggle =
    toggle === undefined && inspectKey !== undefined
      ? parseKey(data) === inspectKey
      : matches(data, toggle ?? "alt+i");
  if (shouldToggle) return "toggleInspection";
  if (matches(data, user["presentable.previousTurn"] ?? "ctrl+alt+up")) {
    return "previousTurn";
  }
  if (matches(data, user["presentable.nextTurn"] ?? "ctrl+alt+down")) {
    return "nextTurn";
  }
}

export function searchAction(data: string) {
  const user = getKeybindings().getUserBindings();
  if (
    matches(data, user["presentable.search.toggle"]) ||
    matches(data, user["presentable.search.exit"])
  ) {
    return "exit";
  }
  if (matches(data, user["presentable.search.previous"] ?? "up")) {
    return "previous";
  }
  if (matches(data, user["presentable.search.next"] ?? "down")) return "next";
}

const INSPECTION_ACTIONS = [
  "exit",
  "nextAction",
  "copy",
  "previous",
  "next",
  "collapse",
  "expand",
  "activate",
] as const;

type Action = (typeof INSPECTION_ACTIONS)[number];

const DEFAULTS: Record<Action, KeyId | KeyId[]> = {
  exit: "escape",
  previous: "up",
  next: "down",
  collapse: "left",
  expand: "right",
  activate: "enter",
  nextAction: "tab",
  copy: ["c", "shift+c"],
};

function binding(user: KeybindingsConfig, action: Action) {
  return user[`presentable.inspection.${action}`] ?? DEFAULTS[action];
}

export function inspectionAction(data: string) {
  const user = getKeybindings().getUserBindings();
  return INSPECTION_ACTIONS.find((action) =>
    matches(data, binding(user, action)),
  );
}

const LABELS = new Map([
  ["up", "↑"],
  ["down", "↓"],
  ["left", "←"],
  ["right", "→"],
  ["escape", "Esc"],
]);

function label(user: KeybindingsConfig, action: Action) {
  const keys = binding(user, action);
  const key = Array.isArray(keys) ? keys[0] : keys;
  return key
    ?.split("+")
    .map(
      (part) =>
        LABELS.get(part) ?? part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join("+");
}

export function inspectionHint(theme: Theme) {
  const hint = keyHint(theme);
  const user = getKeybindings().getUserBindings();
  return (action: Action, text: string, paired?: Action) => {
    const first = label(user, action);
    const second = paired && label(user, paired);
    if (!first) return second ? hint(second, text) : "";
    if (!second) return hint(first, text);
    const pair = first + second;
    return hint(
      pair === "↑↓" || pair === "←→" ? pair : `${first}/${second}`,
      text,
    );
  };
}
