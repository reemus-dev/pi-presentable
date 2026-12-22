import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {TLocalizedValidationError} from "typebox/error";
import {Value} from "typebox/value";
import type {Theme, ThemeColor} from "@earendil-works/pi-coding-agent";
import {visibleWidth} from "@earendil-works/pi-tui";
import type * as Api from "../api.js";

const strict = {additionalProperties: false};
const text = Type.String();
const label = Type.String({pattern: "\\S"});
const number = Type.Integer({minimum: 1, maximum: Number.MAX_SAFE_INTEGER});
const amount = Type.Number({minimum: 0, maximum: Number.MAX_VALUE});

const TargetSchema = Type.Union([
  text,
  Type.Object({kind: Type.Literal("path"), text}, strict),
  Type.Object(
    {kind: Type.Literal("code"), text, language: Type.Optional(text)},
    strict,
  ),
]);

const Line = Type.Union([
  Type.Object({kind: Type.Literal("gap")}, strict),
  Type.Object({kind: Type.Literal("removed"), old: number, text}, strict),
  Type.Object({kind: Type.Literal("added"), next: number, text}, strict),
  Type.Object(
    {kind: Type.Literal("context"), old: number, next: number, text},
    strict,
  ),
]);

const Field = Type.Object(
  {
    label: text,
    title: Type.Optional(text),
    value: text,
    detail: Type.Optional(text),
  },
  strict,
);
const Structured = Type.Union([
  Type.Object(
    {
      kind: Type.Literal("fields"),
      rows: Type.Immutable(Type.Array(Field)),
      footer: Type.Optional(text),
    },
    strict,
  ),
  Type.Object(
    {
      kind: Type.Literal("text"),
      text,
      tone: Type.Optional(Type.Literal("error")),
    },
    strict,
  ),
  Type.Object({kind: Type.Literal("markdown"), text}, strict),
  Type.Object(
    {
      kind: Type.Literal("code"),
      text,
      language: Type.Optional(text),
      path: Type.Optional(text),
    },
    strict,
  ),
  Type.Object(
    {
      kind: Type.Literal("diff"),
      path: text,
      lines: Type.Immutable(Type.Array(Line)),
    },
    strict,
  ),
]);
const Common = Type.Union([
  Type.Object({kind: Type.Literal("none")}, strict),
  Type.Object({kind: Type.Literal("native")}, strict),
  ...Structured.anyOf,
]);
const Detail = Type.Union([
  ...Common.anyOf,
  Type.Object(
    {
      kind: Type.Literal("native-result"),
      source: Type.Optional(text),
      compact: Type.Optional(Type.Boolean()),
    },
    strict,
  ),
]);
const Copy = Type.Object(
  {
    label,
    text,
    kind: Type.Optional(
      Type.Union([Type.Literal("command"), Type.Literal("script")]),
    ),
  },
  strict,
);
const heading = {
  label: Type.Optional(label),
  icon: Type.Optional(text),
  color: Type.Optional(text),
  target: Type.Optional(TargetSchema),
  expandedTarget: Type.Optional(TargetSchema),
  note: Type.Optional(text),
  copy: Type.Optional(Type.Immutable(Type.Array(Copy, {maxItems: 8}))),
};
const row = {
  ...heading,
  openPath: Type.Optional(text),
};
const effects = {
  failure: Type.Optional(text),
  timeoutSeconds: Type.Optional(amount),
  changedFiles: Type.Optional(
    Type.Immutable(Type.Array(Type.String({minLength: 1}))),
  ),
};
// Validate one level at a time so a cycle cannot exhaust the call stack.
const children = Type.Optional(Type.Array(Type.Unknown()));
const child = {
  ...heading,
  key: label,
  label,
  children,
  detail: Type.Optional(Structured),
};
const Section = Type.Object(
  {
    ...child,
    kind: Type.Literal("section"),
    resultImages: Type.Optional(Type.Boolean()),
  },
  strict,
);
const Activity = Type.Object(
  {
    ...child,
    ...effects,
    kind: Type.Literal("activity"),
    state: Type.Union([
      Type.Literal("queued"),
      Type.Literal("running"),
      Type.Literal("failed"),
      Type.Literal("done"),
      Type.Literal("cancelled"),
      Type.Literal("not run"),
    ]),
    durationMs: Type.Optional(amount),
    cost: Type.Optional(amount),
  },
  strict,
);
const Description = Type.Object(
  {
    ...row,
    ...effects,
    children,
    cancelled: Type.Optional(Type.Boolean()),
    runningTail: Type.Optional(text),
    detail: Type.Optional(Detail),
  },
  strict,
);
const Notice = Type.Object(
  {
    ...row,
    check: Type.Optional(Type.Undefined()),
    outcome: Type.Optional(
      Type.Union([
        Type.Literal("neutral"),
        Type.Literal("passed"),
        Type.Literal("failed"),
      ]),
    ),
    detail: Type.Optional(Common),
  },
  strict,
);
const Check = Type.Object(
  {
    ...row,
    check: Type.Union([Type.Literal("turn"), Type.Literal("response")]),
    outcome: Type.Union([Type.Literal("passed"), Type.Literal("failed")]),
    detail: Type.Optional(Common),
  },
  strict,
);

// Check both directions without making consumers compile the validators.
// Theme tokens and the recursive edge are validated separately below.
type Contract<Public, Parsed extends Public> = [Public] extends [Parsed]
  ? Public
  : never;
type Color = {color?: ThemeColor};
type Branch<T> = Omit<T, "children"> &
  Color & {children?: readonly Api.Child[]};
type Child = Contract<
  Api.Child,
  Branch<Type.Static<typeof Section>> | Branch<Type.Static<typeof Activity>>
>;
type ToolPresentation = Contract<
  Api.ToolPresentation,
  Branch<Type.Static<typeof Description>>
>;
type NoticePresentation = Contract<
  Api.NoticePresentation,
  (Type.Static<typeof Notice> | Type.Static<typeof Check>) & Color
>;

const description = Compile(Description);
const notice = Compile(Notice);
const check = Compile(Check);
const section = Compile(Section);
const activity = Compile(Activity);

type Variant = (
  | typeof Detail.anyOf
  | typeof TargetSchema.anyOf
  | typeof Line.anyOf
)[number];

// TypeBox caps errors across all union branches. On failure, inspect only the
// selected variant so a different kind can't hide the actual field error.
function variantProblem(
  variants: readonly Variant[],
  value: unknown,
  path: string,
): string {
  if (typeof value !== "object" || value === null) return `${path} is invalid`;
  if (!("kind" in value)) return `${path}/kind is required`;
  const schema = variants.find(
    (item) => Type.IsObject(item) && item.properties.kind.const === value.kind,
  );
  if (!schema) return `${path}/kind is invalid`;
  const errors = Value.Errors(schema, value);
  const line = /^\/lines\/(\d+)/u.exec(errors[0]?.instancePath ?? "");
  if (line && "lines" in value && Array.isArray(value.lines)) {
    return variantProblem(
      Line.anyOf,
      value.lines[Number(line[1])],
      path + line[0],
    );
  }
  return problem(errors, path);
}

function rowProblem(
  value: ToolPresentation | NoticePresentation | Child,
  errors: TLocalizedValidationError[],
  details: readonly Variant[],
  parent = "",
) {
  const field = errors[0]?.instancePath.split("/")[1];
  if (field === "detail") {
    return variantProblem(details, value.detail, `${parent}/detail`);
  }
  if (field === "target" || field === "expandedTarget") {
    return variantProblem(
      TargetSchema.anyOf,
      value[field],
      `${parent}/${field}`,
    );
  }
  return problem(errors, parent);
}

function problem(errors: TLocalizedValidationError[], parent = "") {
  const error =
    errors.findLast(({keyword}) => keyword === "anyOf") ?? errors[0];
  if (!error) return "invalid description";
  const {instancePath, keyword} = error;
  const path = parent + instancePath;
  if (!/^(?:\/[\w-]{1,48})*$/u.test(path)) return "invalid field name";
  if (keyword === "boolean") return `unknown field ${path}`;
  if (keyword === "required") {
    return `${path}/${error.params.requiredProperties[0]} is required`;
  }
  if (keyword === "type") {
    return `${path || "description"} must be ${String(error.params.type)}`;
  }
  return `${path || "description"} is invalid (${keyword})`;
}

function invalidHeading(value?: string) {
  return value !== undefined && /[\p{Cc}\uFFF9-\uFFFB]/u.test(value);
}

function invalidRow(
  value: ToolPresentation | Child | NoticePresentation,
  theme: Theme,
) {
  if (value.color !== undefined) {
    try {
      theme.getFgAnsi(value.color);
    } catch {
      return "unknown theme color";
    }
  }
  const {label: title, icon, copy} = value;
  if (invalidHeading(title) || invalidHeading(icon)) return "invalid heading";
  if (icon && visibleWidth(icon) !== 1) return "expected a one-cell icon";
  if (copy?.some((action) => invalidHeading(action.label))) {
    return "invalid copy label";
  }
}

/** Return only reasons safe to show, never tool data or a thrown error. */
export function invalidDescription(value: ToolPresentation, theme: Theme) {
  if (!description.Check(value)) {
    return rowProblem(value, description.Errors(value), Detail.anyOf);
  }
  const reason = invalidRow(value, theme);
  if (reason || !value.children) return reason;

  const seen = new Set<Child>();
  let images = false;
  function visit(
    nodes: readonly Child[],
    depth: number,
    parent: string,
  ): string | undefined {
    if (depth > 8) return "child tree too deep";
    const keys = new Set<string>();
    for (const [i, item] of nodes.entries()) {
      const path = `${parent}/children/${i}`;
      if (item?.kind !== "section" && item?.kind !== "activity") {
        return `${path}/kind is invalid`;
      }
      const schema = item.kind === "section" ? section : activity;
      if (!schema.Check(item)) {
        return rowProblem(item, schema.Errors(item), Structured.anyOf, path);
      }
      if (seen.has(item) || keys.has(item.key)) {
        return `duplicate child at ${path}`;
      }
      seen.add(item);
      keys.add(item.key);
      if (item.kind === "section" && item.resultImages) {
        if (images) return "multiple image sections";
        images = true;
      }
      const invalid = invalidRow(item, theme);
      if (invalid) return `${path}: ${invalid}`;
      if (item.children) {
        const nested = visit(item.children, depth + 1, path);
        if (nested) return nested;
      }
    }
  }
  return visit(value.children, 1, "");
}

export function invalidNotice(value: NoticePresentation, theme: Theme) {
  const schema = value?.check === undefined ? notice : check;
  if (!schema.Check(value)) {
    return rowProblem(value, schema.Errors(value), Common.anyOf);
  }
  return invalidRow(value, theme);
}
