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

export type Activity = {
  verb: string;
  target: string;
  state: "queued" | "running" | "failed" | "done";
};

export function describeCall(name: string, args: Record<string, unknown>) {
  const path = typeof args.path === "string" ? args.path : "…";
  switch (name) {
    case "read":
      return {verb: "Read", target: path};
    case "write":
      return {verb: "Write", target: path};
    case "edit":
      return {verb: "Edit", target: path};
    case "ls":
      return {verb: "List", target: path};
    case "grep":
    case "find":
      return {
        verb: "Search",
        target: typeof args.pattern === "string" ? args.pattern : "…",
      };
    case "bash":
      return {
        verb: "Bash",
        target: typeof args.command === "string" ? args.command : "…",
      };
  }
}

export function groupTitle(calls: readonly Activity[]): string {
  if (calls.every((call) => call.verb === "Read")) {
    return "Reading";
  }
  if (calls.every((call) => ["Read", "List", "Search"].includes(call.verb))) {
    return "Investigation";
  }
  if (calls.every((call) => ["Edit", "Write"].includes(call.verb))) {
    return "Changes";
  }
  if (calls.every((call) => call.verb === "Bash")) {
    return "Commands";
  }
  return "Activity";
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
