export type Role = "user" | "progress" | "pending" | "reply";

// A provider may finish a text block before it knows whether a call follows.
// Keep unclassified prose in the reading column so answers don't move on stop.
export function proseRole(
  signature: string | undefined,
  hasCalls: boolean,
  streaming: boolean,
): Role {
  if (signature?.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(signature);
      if (
        typeof value === "object" &&
        value !== null &&
        "v" in value &&
        value.v === 1 &&
        "id" in value &&
        typeof value.id === "string" &&
        "phase" in value
      ) {
        if (value.phase === "commentary") {
          return "progress";
        }
        if (value.phase === "final_answer") {
          return "reply";
        }
      }
    } catch {
      // Most signatures are opaque, not versioned JSON.
    }
  }
  if (hasCalls) {
    return "progress";
  }
  return streaming ? "pending" : "reply";
}

export type BuiltinLabel = {
  verb: "Read" | "Write" | "Edit" | "List" | "Search" | "Bash";
  target: string;
};

export type Activity = {
  verb: BuiltinLabel["verb"] | "Tool" | "Notice" | "Codemode" | "Section";
  label?: string;
  state: "queued" | "running" | "failed" | "done" | "cancelled" | "not run";
};

function readRange(offset: unknown, limit: number | undefined) {
  const start = typeof offset === "number" ? offset : 1;
  if (limit !== undefined) return `:${start}-${start + limit - 1}`;
  return start > 1 ? `:${start}` : "";
}

export function describeCall(
  name: string,
  args: Record<string, unknown>,
): BuiltinLabel | undefined {
  const file = args.file_path ?? args.path;
  const path = typeof file === "string" ? file : "…";
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const suffix = limit === undefined ? "" : ` (limit ${limit})`;
  switch (name) {
    case "read":
      return {verb: "Read", target: path + readRange(args.offset, limit)};
    case "write":
      return {verb: "Write", target: path};
    case "edit":
      return {verb: "Edit", target: path};
    case "ls":
      return {
        verb: "List",
        target: (typeof file === "string" ? file : ".") + suffix,
      };
    case "grep":
    case "find": {
      const pattern = typeof args.pattern === "string" ? args.pattern : "…";
      const location = typeof file === "string" ? ` in ${file}` : "";
      const glob = typeof args.glob === "string" ? ` (${args.glob})` : "";
      return {verb: "Search", target: pattern + location + glob + suffix};
    }
    case "bash": {
      const command = typeof args.command === "string" ? args.command : "…";
      return {verb: "Bash", target: command};
    }
  }
}

export function groupTitle(calls: readonly Activity[]): string {
  const names = [...new Set(calls.map((call) => call.label ?? call.verb))];
  return names.length > 2 ? "Tools" : names.join(" + ");
}

// Only calls are transparent to their neighbours. A native card, even one we
// don't know how to measure or interpret, always ends the current run.
export function groupAdjacent<Call, Other>(
  items: readonly ({call: Call} | {other: Other})[],
) {
  const groups: ({calls: Call[]} | {other: Other})[] = [];
  for (const item of items) {
    if ("other" in item) {
      groups.push(item);
      continue;
    }
    const last = groups.at(-1);
    if (last && "calls" in last) {
      last.calls.push(item.call);
    } else {
      groups.push({calls: [item.call]});
    }
  }
  return groups;
}
