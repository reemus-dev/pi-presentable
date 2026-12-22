import {parsePatch} from "diff";
import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {ThemeColor} from "@earendil-works/pi-coding-agent";
import {truncateToWidth} from "@earendil-works/pi-tui";
import type {
  CopySource,
  DiffLine,
  Presentable,
  Target,
  ToolContext,
  ToolPresentation,
} from "../api.js";

type BuiltinLabel = {
  label: string;
  icon: string;
  color: ThemeColor;
  target: Target;
  changedFiles?: readonly string[];
};

function numericArgument(value: unknown) {
  const number =
    typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number)
    ? number
    : undefined;
}

function readRange(args: Record<string, unknown>) {
  const start = numericArgument(args.offset ?? 1);
  const limit = numericArgument(args.limit);
  if (start === undefined) return "";
  if (args.limit !== undefined && args.limit !== null && limit === undefined) {
    return "";
  }
  if (limit !== undefined) return `:${start}-${start + limit - 1}`;
  return start > 1 ? `:${start}` : "";
}

function toolPath(name: string, args: Record<string, unknown>) {
  if (name === "ls") return args.path === "" ? "." : (args.path ?? ".");
  return args.path ?? args.file_path;
}

export function describeCall(
  name: string,
  args: Record<string, unknown>,
  icon: Presentable["icons"],
): BuiltinLabel | undefined {
  const file = toolPath(name, args);
  const path = typeof file === "string" ? file : "…";
  const changedFiles = typeof file === "string" && file ? [file] : undefined;
  const limit = numericArgument(args.limit);
  const suffix = limit === undefined ? "" : ` (limit ${limit})`;

  switch (name) {
    case "read":
      return {
        label: "Read",
        icon: icon.lines,
        color: "mdLink",
        target: {kind: "path", text: path + readRange(args)},
      };
    case "write":
      return {
        label: "Write",
        icon: icon.write,
        color: "syntaxVariable",
        changedFiles,
        target: {kind: "path", text: path},
      };
    case "edit":
      return {
        label: "Edit",
        icon: icon.diff,
        color: "toolDiffAdded",
        changedFiles,
        target: {kind: "path", text: path},
      };
    case "ls":
      return {
        label: "List",
        icon: icon.lines,
        color: "mdLink",
        target: {
          kind: "path",
          text: (typeof file === "string" ? file : ".") + suffix,
        },
      };
    case "grep":
    case "find": {
      const pattern = typeof args.pattern === "string" ? args.pattern : "…";
      const location = typeof file === "string" ? ` in ${file}` : "";
      const glob = typeof args.glob === "string" ? ` (${args.glob})` : "";
      return {
        label: "Search",
        icon: icon.search,
        color: "syntaxType",
        target: pattern + location + glob + suffix,
      };
    }
    case "bash": {
      const command = typeof args.command === "string" ? args.command : "…";
      return {
        label: "Bash",
        icon: icon.shell,
        color: "bashMode",
        target: {kind: "code", language: "bash", text: command},
      };
    }
  }
}

export function writtenLines(content: string) {
  if (content === "") return "empty file";
  const count = content.replace(/\n$/u, "").split("\n").length;
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

/**
 * Summarizes sanitized stock output.
 *
 * Bash appends its diagnostic after stdout, so its reason is the last line.
 */
export function failureLine(error: string, bash = false) {
  const text = error.trim();
  if (text.startsWith("ENOENT: no such file or directory,")) return "Not found";
  if (text.startsWith("EACCES: permission denied,")) return "Permission denied";

  const last = text.slice(text.lastIndexOf("\n") + 1);
  const line =
    bash &&
    /^Command (?:exited with code |timed out after |terminated without an exit code)/u.test(
      last,
    )
      ? last
      : text.split("\n", 1)[0];

  if (line) return truncateToWidth(line.replaceAll(/\s+/gu, " "), 160, "…");
}

const Details = Compile(
  Type.Object({
    truncation: Type.Optional(Type.Object({truncated: Type.Boolean()})),
    linesTruncated: Type.Optional(Type.Boolean()),
    matchLimitReached: Type.Optional(Type.Number()),
    entryLimitReached: Type.Optional(Type.Number()),
    resultLimitReached: Type.Optional(Type.Number()),
  }),
);

function excerpt({name, args, result}: ToolContext) {
  if (name === "read" && readRange(args)) return true;
  const value = result?.details;
  const details = Details.Check(value) ? value : undefined;
  return (
    details?.truncation?.truncated === true ||
    details?.linesTruncated === true ||
    details?.entryLimitReached !== undefined ||
    details?.matchLimitReached !== undefined ||
    details?.resultLimitReached !== undefined
  );
}

const EditDetails = Compile(
  Type.Object({
    diff: Type.String(),
    patch: Type.Optional(Type.String()),
  }),
);

/**
 * Reads Pi's numbered diff.
 *
 * Context rows carry the old line number and additions the new one. Skipped
 * context advances both equally, so the running difference survives gaps.
 */
function parseEdit(diff: string) {
  const lines: DiffLine[] = [];
  let delta = 0;
  for (const row of diff.split("\n")) {
    if (row.trim() === "...") {
      lines.push({kind: "gap"});
      continue;
    }
    const match = /^([ +-]) *(\d+) (.*)$/u.exec(row);
    if (!match) return;
    const [, sign, number, text = ""] = match;
    const line = Number(number);
    if (sign === "+") {
      delta++;
      lines.push({kind: "added", next: line, text});
    } else if (sign === "-") {
      delta--;
      lines.push({kind: "removed", old: line, text});
    } else {
      lines.push({kind: "context", old: line, next: line + delta, text});
    }
  }
  return lines;
}

// Pi 1.11 tries these spellings of the argument, never of the working directory.
function editSpellings(path: string) {
  const plain = path.replaceAll(
    /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/gu,
    " ",
  );
  return [path, plain].flatMap((name) => {
    const nfd = name.normalize("NFD");
    return [
      name,
      name.replaceAll(/ (AM|PM)\./giu, "\u202F$1."),
      nfd,
      name.replaceAll("'", "’"),
      nfd.replaceAll("'", "’"),
    ];
  });
}

function matchesEditSpelling(path: string, shown: string) {
  if (!path.startsWith("file://")) return editSpellings(path).includes(shown);

  // Pi varies decoded URL components together, preserving the host and suffix.
  try {
    const url = new URL(path);
    const names = url.pathname.split("/").map(decodeURIComponent);
    if (names.some((name) => name.includes("/"))) return false;
    const decoded = names.join("/");
    return editSpellings(decoded).some((variant) => {
      if (variant === decoded) return false;
      url.pathname = variant
        .split("/")
        .map(encodeURIComponent)
        .join("/")
        .replaceAll("%3A", ":");
      return url.href === shown;
    });
  } catch {
    return false;
  }
}

// The stock success message and both patch headers must agree. Pi 1.10
// records the argument itself, leaving its usual path resolution intact.
function editFallback(
  {result, argsComplete, isPartial}: ToolContext,
  path: string | undefined,
  patch: string | undefined,
) {
  if (
    !path ||
    !patch ||
    !argsComplete ||
    isPartial ||
    result?.content.length !== 1
  ) {
    return;
  }
  const message = result.content[0]?.text ?? "";
  const shown =
    /^Successfully replaced [1-9]\d* block\(s\) in ([^\r\n\t\0]+)\.$/u.exec(
      message,
    )?.[1];
  if (!shown || shown === path) return;
  if (!patch.startsWith(`--- ${shown}\n+++ ${shown}\n@@ -`)) return;
  if (!matchesEditSpelling(path, shown)) return;
  // Inside a hunk, removing `--` and adding `++` also looks like a file header.
  try {
    if (parsePatch(patch).length !== 1) return;
  } catch {
    return;
  }
  return shown;
}

function edit(
  input: ToolContext,
  header: ToolPresentation,
): ToolPresentation | undefined {
  const {state, result, native, isPartial} = input;
  const details = EditDetails.Check(result?.details)
    ? result.details
    : undefined;
  const diff = details?.diff ?? native.liveDiff;
  if (!diff) {
    if (isPartial) return {...header, copy: []};
    return;
  }
  const lines = parseEdit(diff);
  if (!lines) return;
  const patch = state === "done" ? details?.patch : undefined;
  const fallback = editFallback(input, header.openPath, patch);
  if (fallback) {
    header.target = {kind: "path", text: fallback};
    header.changedFiles = [fallback];
    header.openPath = fallback;
  }
  return {
    ...header,
    detail: {kind: "diff", path: header.openPath ?? "", lines},
    copy: patch ? [{label: "patch", text: patch}] : [],
  };
}

function write(
  {args, argsComplete, result, isPartial}: ToolContext,
  header: ToolPresentation,
): ToolPresentation | undefined {
  const {content} = args;
  if (typeof content !== "string") {
    if (!isPartial) return;
    return {...header, detail: {kind: "native-result"}, copy: []};
  }

  return {
    ...header,
    note: writtenLines(content),
    detail: {kind: "code", path: header.openPath ?? "…", text: content},
    copy:
      argsComplete && !isPartial && result && content
        ? [{label: "content", text: content}]
        : [],
  };
}

function outputCopy(input: ToolContext, text: string) {
  const copy: CopySource[] = [];
  const {command} = input.args;
  if (
    input.name === "bash" &&
    input.argsComplete &&
    typeof command === "string" &&
    command
  ) {
    copy.push({kind: "command", label: "command", text: command});
  }
  if (text) copy.push({label: excerpt(input) ? "excerpt" : "output", text});
  return copy;
}

function output(
  input: ToolContext,
  header: ToolPresentation,
  api: Presentable,
): ToolPresentation {
  const {name, state, isPartial, result} = input;
  const bash = name === "bash";
  const read = name === "read";
  let copy: CopySource[] = [];
  let source: string | undefined;
  if (result && !isPartial) {
    const text = api.text(result.content);
    copy = outputCopy(input, text);
    if (text) {
      // Only Read preserves leading whitespace in Pi's result renderer.
      source = read ? text.trimEnd() : text.trim();
    }
    if (state === "failed" && result.isError) {
      if (bash && /(?:^|\n\n)Command aborted$/u.test(text)) {
        header.cancelled = true;
      } else {
        header.failure = failureLine(text, bash);
      }
    }
  }

  if (bash && state === "running") {
    const last = result?.content.at(-1);
    if (last?.text) header.runningTail = api.text([last]);
  }
  const compact =
    read && result?.content.some((block) => block.type === "image");
  return {...header, copy, detail: {kind: "native-result", source, compact}};
}

type Describe = (
  input: ToolContext,
  header: ToolPresentation,
  api: Presentable,
) => ToolPresentation | undefined;

function change(describe: Describe): Describe {
  return (input, header, api) => {
    if (!input.result?.isError) return describe(input, header, api);
    // Pi may suppress an error already shown in the change preview.
    const text = api.text(input.result.content);
    return {
      ...header,
      failure: input.state === "failed" ? failureLine(text) : undefined,
      copy: [],
      detail: {kind: "text", text, tone: "error"},
    };
  };
}

export function builtin(api: Presentable) {
  function stock(describe: Describe) {
    return (input: ToolContext): ToolPresentation | undefined => {
      if (!input.native.isStock) return;
      const {name, args, result, state} = input;
      if (
        name !== "read" &&
        result?.content.some((block) => block.type !== "text")
      ) {
        return;
      }
      const header: ToolPresentation | undefined = describeCall(
        name,
        args,
        api.icons,
      );
      if (!header) return;
      if (name === "bash" && typeof args.timeout === "number") {
        header.timeoutSeconds = args.timeout;
      }
      // Projection already displays the provider error once for the batch.
      if (state === "not run") {
        return {...header, detail: {kind: "none"}, copy: []};
      }
      if (typeof header.target === "object" && header.target.kind === "path") {
        const path = toolPath(name, args);
        if (typeof path === "string") header.openPath = path;
      }
      return describe(input, header, api);
    };
  }

  api.presentTool("edit", stock(change(edit)));
  api.presentTool("write", stock(change(write)));
  api.presentTool(["ls", "read", "grep", "find", "bash"], stock(output));
}
