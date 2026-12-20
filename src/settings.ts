import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {getAgentDir} from "@earendil-works/pi-coding-agent";
import type {IconStyle} from "./icons.js";

const FILE = "pi-presentable.json";
const KEY = "icons.style";

type Scope = "global" | "project";
type Settings = {[KEY]?: IconStyle};

function environmentKey(key: keyof Settings) {
  return `PI_PRESENTABLE_${key.toUpperCase().replaceAll(".", "_")}`;
}

function isIconStyle(value: unknown): value is IconStyle {
  return value === "unicode" || value === "nerd";
}

function read(path: string): Settings {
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

  if (!(KEY in value)) return value;

  const style = value[KEY];
  if (!isIconStyle(style)) {
    throw new TypeError(`Expected "unicode" or "nerd" for ${KEY}`);
  }

  return {...value, [KEY]: style};
}

export function iconSettings(
  cwd: string,
  warn: (message: string) => void,
): {
  style: IconStyle;
  scope: Scope;
  save(style: IconStyle, scope: Scope): IconStyle;
} {
  const paths = {
    global: join(getAgentDir(), FILE),
    project: join(cwd, ".pi", FILE),
  };

  function load(path: string): Settings {
    try {
      return read(path);
    } catch (error) {
      warn(`Ignoring ${path}: ${String(error)}`);
      return {};
    }
  }

  const global = load(paths.global);
  const project = load(paths.project);

  const value = process.env[environmentKey(KEY)];
  const override = isIconStyle(value) ? value : undefined;

  return {
    style: override ?? project[KEY] ?? global[KEY] ?? "unicode",
    scope: project[KEY] === undefined ? "global" : "project",
    save(style, scope) {
      const path = paths[scope];
      const settings = read(path);
      settings[KEY] = style;
      mkdirSync(dirname(path), {recursive: true});
      writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
      return override ?? style;
    },
  };
}
