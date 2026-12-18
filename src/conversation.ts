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
