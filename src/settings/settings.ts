import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {getAgentDir} from "@earendil-works/pi-coding-agent";
import {
  BUNDLED,
  isPresenterKey,
  type PresenterKey,
} from "../presenters/bundled.js";
import type {IconStyle} from "../theme/icons.js";

const FILE = "pi-presentable.json";
const COMPACT = "images.compact.rows";
const EXPANDED = "images.expanded.rows";
export const LIMITS = {
  "reading.width": {min: 20, max: 1000},
  [COMPACT]: {min: 0, max: 100},
  [EXPANDED]: {min: 1, max: 100},
} as const;

export type Scope = "global" | "project";
export type Preferences = Partial<Record<PresenterKey, boolean>> & {
  "icons.style": IconStyle;
  "reading.width": number | "full";
  "tools.groups.defaultState": "expanded" | "collapsed";
  [COMPACT]: number;
  [EXPANDED]: number;
};
export type Key = keyof Preferences;

export const DEFAULTS: Preferences = {
  "icons.style": "unicode",
  "reading.width": 88,
  "tools.groups.defaultState": "expanded",
  [COMPACT]: 3,
  [EXPANDED]: 8,
};
for (const {key} of BUNDLED) DEFAULTS[key] = false;
export const SETTING_KEYS = Object.keys(DEFAULTS).filter((key): key is Key =>
  Object.hasOwn(DEFAULTS, key),
);

function environmentKey(key: Key) {
  const name = key.replaceAll(".", "_").replaceAll(/[A-Z]/gu, "_$&");
  return `PI_PRESENTABLE_${name.toUpperCase()}`;
}

function integer(key: keyof typeof LIMITS, value: unknown) {
  const {min, max} = LIMITS[key];
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  ) {
    return value;
  }
  const alternative = key === "reading.width" ? " or “full”" : "";
  throw new RangeError(
    `Enter a whole number from ${min} to ${max}${alternative}.`,
  );
}

function parse(target: Partial<Preferences>, key: Key, value: unknown) {
  if (isPresenterKey(key)) {
    if (typeof value !== "boolean") {
      throw new TypeError(`${key} must be true or false`);
    }
    target[key] = value;
    return;
  }
  switch (key) {
    case "icons.style":
      if (value !== "unicode" && value !== "nerd") {
        throw new TypeError(`${key} must be "unicode" or "nerd"`);
      }
      target[key] = value;
      break;
    case "tools.groups.defaultState":
      if (value !== "expanded" && value !== "collapsed") {
        throw new TypeError(`${key} must be "expanded" or "collapsed"`);
      }
      target[key] = value;
      break;
    case "reading.width":
      target[key] = value === "full" ? value : integer(key, value);
      break;
    case COMPACT:
    case EXPANDED:
      target[key] = integer(key, value);
      break;
  }
}

function input(value: string) {
  const text = value.trim();
  return /^\d+$/u.test(text) ? Number(text) : text;
}

function read(path: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }

  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Expected a JSON object");
  }
  return {...value};
}

export function settings(
  trustedProject: string | undefined,
  report: (message: string) => void,
) {
  const warnings = new Set<string>();
  function warn(message: string, id = message) {
    if (warnings.has(id)) return;
    warnings.add(id);
    report(message);
  }

  const paths = {
    global: join(getAgentDir(), FILE),
    project: trustedProject && join(trustedProject, ".pi", FILE),
  };

  function load(path: string, editing: boolean) {
    try {
      return read(path);
    } catch (error) {
      if (editing) {
        throw new Error(`Cannot read ${path}: ${String(error)}`, {
          cause: error,
        });
      }
      warn(`Ignoring ${path}: ${String(error)}`);
      return {};
    }
  }

  function layer(
    parent: Preferences,
    source: Record<string, unknown>,
    path: string,
  ) {
    const values: Partial<Preferences> = {};
    for (const key of SETTING_KEYS) {
      const raw = source[key];
      if (raw === undefined) continue;
      try {
        parse(values, key, raw);
      } catch (error) {
        warn(`Ignoring ${key} in ${path}: ${String(error)}`);
      }
    }

    const compact = values[COMPACT] ?? parent[COMPACT];
    const expanded = values[EXPANDED] ?? parent[EXPANDED];
    if (compact > expanded) {
      const message = `Expanded height (${expanded}) must be at least compact height (${compact}).`;

      // Prefer expanded if either setting could work with its inherited counterpart.
      if (expanded < parent[COMPACT]) delete values[EXPANDED];
      if (compact > (values[EXPANDED] ?? parent[EXPANDED])) {
        delete values[COMPACT];
      }
      warn(
        `Ignoring conflicting image rows in ${path}: ${message}`,
        `rows:${path}`,
      );
    }
    return values;
  }

  function resolve(change?: {
    scope: Scope;
    key: Key;
    value: string | boolean | undefined;
  }) {
    function file(scope: Scope, parent: Preferences) {
      const path = paths[scope];
      if (!path) {
        if (change?.scope === scope) throw new Error("Project not trusted");
        return {};
      }
      const target = load(path, change?.scope === scope);
      const active = layer(parent, target, path);
      if (change?.scope !== scope) return active;

      const {key, value} = change;
      if (value === undefined) {
        if (!Object.hasOwn(target, key)) return active;
        delete target[key];
        delete active[key];
      } else {
        target[key] = typeof value === "boolean" ? value : input(value);
        parse(active, key, target[key]);
      }

      // Validate against the active counterpart before reconsidering ignored keys.
      const compact = active[COMPACT] ?? parent[COMPACT];
      const expanded = active[EXPANDED] ?? parent[EXPANDED];
      if (compact > expanded) {
        if (key === COMPACT) {
          throw new RangeError(
            value === undefined
              ? `To restore ${compact} compact rows, increase expanded height to at least ${compact} first.`
              : `Use ${expanded} rows or fewer, or increase expanded height first.`,
          );
        }
        throw new RangeError(
          value === undefined
            ? `To restore ${expanded} expanded rows, reduce compact height to ${expanded} or fewer first.`
            : `Use at least ${compact} rows, or reduce compact height first.`,
        );
      }
      try {
        mkdirSync(dirname(path), {recursive: true});
        // Write through settings symlinks. Renaming over this path would replace the link.
        writeFileSync(path, `${JSON.stringify(target, null, 2)}\n`);
      } catch (error) {
        throw new Error(`Cannot save ${path}: ${String(error)}`, {
          cause: error,
        });
      }
      return layer(parent, target, path);
    }

    const saved = file("global", DEFAULTS);
    const global = {...DEFAULTS, ...saved};
    const inheritedNerdFont =
      saved["icons.style"] === undefined && process.env.PI_NERD_FONTS === "1";
    if (inheritedNerdFont) global["icons.style"] = "nerd";

    const overrides = file("project", global);
    const project = {...global, ...overrides};
    const env: Record<string, unknown> = {};
    for (const key of SETTING_KEYS) {
      if (isPresenterKey(key)) continue;
      const value = process.env[environmentKey(key)];
      if (value !== undefined) env[key] = input(value);
    }
    const environment = layer(project, env, "environment");
    const effective = {...project, ...environment};
    return {
      global,
      project,
      effective,
      overrides,
      environment,
      inheritedNerdFont,
    };
  }

  const state = {
    projectTrusted: !!paths.project,
    ...resolve(),
    save(scope: Scope, key: Key, value: string | boolean | undefined) {
      Object.assign(state, resolve({scope, key, value}));
    },
  };
  return state;
}
