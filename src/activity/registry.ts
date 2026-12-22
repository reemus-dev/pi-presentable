import type {Theme} from "@earendil-works/pi-coding-agent";
import type {
  Child,
  ContentBlock,
  EntryContext,
  MessageContext,
  NoticePresentation,
  Presentable,
  Presenter,
  RegisterIntegration,
  ToolContext,
  ToolPresentation,
} from "../api.js";
import {outputText, resultText} from "../messages/copy.js";
import {TOOL_ICONS} from "../theme/icons.js";
import {invalidDescription, invalidNotice} from "./description.js";

type Candidate<Input, Output> = {id: string; present: Presenter<Input, Output>};
type Candidates<Input, Output> = Map<string, Candidate<Input, Output>[]>;

// Keep immutable strings shared. structuredClone duplicates large results for
// every copy action and selection source retained by the transcript.
// Live details can contain callbacks or handles. Skip those only in inputs.
function snapshot<T>(value: T, mode: "strict"): T;
function snapshot(value: unknown): unknown;
function snapshot(value: unknown, mode?: "strict") {
  const seen = new WeakMap<object, unknown>();
  function unsupported() {
    if (mode === "strict") throw new TypeError("Expected plain data");
  }

  function visit(item: unknown): unknown {
    if (typeof item === "function" || typeof item === "symbol") {
      unsupported();
      return;
    }
    if (typeof item !== "object" || item === null) return item;
    if (seen.has(item)) return seen.get(item);

    const array = Array.isArray(item);
    const prototype: unknown = Object.getPrototypeOf(item);
    if (!array && prototype !== Object.prototype && prototype !== null) {
      unsupported();
      return;
    }
    const copy = array ? [] : {};
    if (array) Object.defineProperty(copy, "length", {value: item.length});
    seen.set(item, copy);
    for (const key of Object.keys(item)) {
      const field = Object.getOwnPropertyDescriptor(item, key);
      if (!field || !("value" in field)) {
        unsupported();
        continue;
      }
      Object.defineProperty(copy, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: visit(field.value),
      });
    }
    return copy;
  }
  return visit(value);
}

function blocks(content: readonly ContentBlock[]) {
  return content.map(({type, text}) =>
    text === undefined ? {type} : {type, text},
  );
}

function toolInput({args, result, native, ...call}: ToolContext): ToolContext {
  return {
    ...call,
    args: snapshot(args, "strict"),
    native: {...native},
    result: result && {
      isError: result.isError,
      durationMs: result.durationMs,
      content: blocks(result.content),
      details: snapshot(result.details),
    },
  };
}

// Formatting happens after resolution, sometimes only on a later expansion.
const detailFailures = new WeakMap<object, () => void>();

function trackDetails(
  row: ToolPresentation | NoticePresentation | Child,
  failed: () => void,
) {
  if (row.detail) detailFailures.set(row.detail, failed);
  if ("children" in row && row.children) {
    for (const child of row.children) trackDetails(child, failed);
  }
}

export function reportDetailFailure(detail: object) {
  detailFailures.get(detail)?.();
}

function isAsync(value: unknown) {
  if (
    value === null ||
    (typeof value !== "object" && typeof value !== "function") ||
    !("then" in value) ||
    typeof value.then !== "function"
  ) {
    return false;
  }
  void Promise.resolve(value).catch(() => {});
  return true;
}

/** Collect one session's presenters before any cards are projected. */
export function createRegistry(
  collect: (register: RegisterIntegration) => unknown,
  warn: (id: string, reason: string) => void,
) {
  const tools: Candidates<ToolContext, ToolPresentation> = new Map();
  const messages: Candidates<MessageContext, NoticePresentation> = new Map();
  const entries: Candidates<EntryContext, NoticePresentation> = new Map();
  const ids = new Set<string>();
  const warned = new Set<string>();
  function report(id: string, reason: string) {
    const key = `${id} ${reason.replaceAll(/\/\d+\b/gu, "/#")}`;
    if (warned.has(key)) return;
    warned.add(key);
    void Promise.resolve()
      .then(() => warn(id, reason))
      .catch(() => {});
  }

  let collecting = true;
  const register: RegisterIntegration = (
    id,
    install: (api: Presentable) => unknown,
  ) => {
    if (typeof id !== "string" || !/^[@\w][\w./:@-]{0,127}$/u.test(id)) {
      report("<unknown>", "invalid integration ID");
      return;
    }
    if (!collecting || ids.has(id)) {
      report(
        id,
        collecting ? "duplicate integration ID" : "registration closed",
      );
      return;
    }

    const pending: (() => void)[] = [];
    let open = true;
    let failed = false;
    function stage<Input, Output>(table: Candidates<Input, Output>) {
      return (
        names: string | readonly string[],
        present: Presenter<Input, Output>,
      ) => {
        if (!open) {
          report(id, "registration closed");
          return;
        }
        try {
          const keys = typeof names === "string" ? [names] : names;
          if (
            !Array.isArray(keys) ||
            keys.length === 0 ||
            typeof present !== "function"
          ) {
            throw new TypeError("invalid presenter");
          }
          for (const name of keys) {
            if (typeof name !== "string" || !name.trim()) {
              throw new TypeError("invalid name");
            }
            pending.push(() => {
              const candidates = table.get(name) ?? [];
              candidates.unshift({id, present});
              table.set(name, candidates);
            });
          }
        } catch {
          failed = true;
        }
      };
    }

    ids.add(id);
    try {
      const result = install({
        icons: TOOL_ICONS,
        text: (content) =>
          typeof content === "string"
            ? outputText(content)
            : resultText(content),
        presentTool: stage(tools),
        presentMessage: stage(messages),
        presentEntry: stage(entries),
      });
      open = false;
      if (isAsync(result) || failed) {
        throw new TypeError("invalid installation");
      }
      for (const commit of pending) commit();
    } catch {
      ids.delete(id);
      report(id, "installation failed");
    } finally {
      open = false;
    }
  };

  try {
    const result = collect(register);
    collecting = false;
    if (isAsync(result)) {
      report("<registry>", "expected synchronous registration");
    }
  } catch {
    report("<registry>", "registration failed");
  } finally {
    collecting = false;
  }

  function resolve<Input, Output extends ToolPresentation | NoticePresentation>(
    candidates: Candidate<Input, Output>[] | undefined,
    input: () => Input,
    theme: Theme,
    invalid: (value: Output, theme: Theme) => string | undefined,
  ) {
    function at(index: number): Output | undefined {
      const candidate = candidates?.[index];
      if (!candidate) return;
      const {id, present} = candidate;
      let evaluated = false;
      let lower: Output | undefined;
      function fallback() {
        if (!evaluated) {
          evaluated = true;
          lower = at(index + 1);
        }
        return lower;
      }

      // A decorator may edit even deeply nested fields before declining.
      let active = true;
      let copy: Output | undefined;
      function next() {
        if (!active) return;
        if (!evaluated) copy = snapshot(fallback(), "strict");
        return copy;
      }

      let failure = "could not read presenter input";
      try {
        const context = input();
        failure = "presenter threw";
        const result = present(context, next);
        if (isAsync(result)) {
          report(id, "expected a synchronous description");
        } else if (result !== undefined) {
          failure = "expected a plain data description";
          const description = snapshot(result, "strict");
          const reason = invalid(description, theme);
          if (reason === undefined) {
            trackDetails(description, () =>
              report(id, "could not format detail"),
            );
            return description;
          }
          report(id, reason);
        }
      } catch {
        report(id, failure);
      } finally {
        active = false;
      }
      return fallback();
    }
    return at(0);
  }

  return {
    has: (name: string) => tools.has(name),
    resolve: (input: ToolContext, theme: Theme) =>
      resolve(
        tools.get(input.name),
        () => toolInput(input),
        theme,
        invalidDescription,
      ),
    resolveMessage: (
      {customType, content, details, native}: MessageContext,
      theme: Theme,
    ) =>
      resolve(
        messages.get(customType),
        () => ({
          customType,
          content: typeof content === "string" ? content : blocks(content),
          details: snapshot(details),
          native: {...native},
        }),
        theme,
        invalidNotice,
      ),
    resolveEntry: ({customType, data}: EntryContext, theme: Theme) =>
      resolve(
        entries.get(customType),
        () => ({customType, data: snapshot(data)}),
        theme,
        invalidNotice,
      ),
  };
}

export type Registry = ReturnType<typeof createRegistry>;
