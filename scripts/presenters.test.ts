import assert from "node:assert/strict";
import {test} from "node:test";
import {initTheme} from "@earendil-works/pi-coding-agent";
import {theme} from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import {createRegistry} from "../src/activity/registry.js";
import type {ToolContext} from "../src/api.js";

initTheme("dark");

const call: ToolContext = {
  name: "build",
  args: {project: "client"},
  argsComplete: true,
  isPartial: false,
  state: "done",
  cwd: ".",
  native: {isStock: false},
};

void test("later presenters delegate once and a decline preserves the original description", async () => {
  const order: string[] = [];
  const warnings: string[] = [];
  const registry = createRegistry(
    (register) => {
      register("base", (api) => {
        api.presentTool("build", () => {
          order.push("base");
          return {label: "Build", detail: {kind: "text", text: "success"}};
        });
      });
      register("decline", (api) => {
        api.presentTool("build", (_, next): undefined => {
          order.push("decline");
          const detail = next()?.detail;
          if (detail?.kind === "text") detail.text = "discarded";
        });
      });
      register("decorate", (api) => {
        api.presentTool("build", (_, next) => {
          order.push("decorate");
          return {...next(), label: `${next()?.label} client`};
        });
      });
    },
    (id) => {
      warnings.push(id);
    },
  );

  assert.deepEqual(registry.resolve(call, theme), {
    label: "Build client",
    detail: {kind: "text", text: "success"},
  });
  assert.deepEqual(order, ["decorate", "decline", "base"]);
  await Promise.resolve();
  assert.deepEqual(warnings, []);
});

void test("broken presenters fall through on live data and warn once without leaking output", async () => {
  const warnings: string[] = [];
  const registry = createRegistry(
    (register) => {
      register("base", (api) => {
        api.presentTool("build", ({result}) => ({
          label: "Build",
          target: api.text(result?.content ?? []),
        }));
      });
      register("broken", (api) => {
        api.presentTool("build", () => ({label: "Build", targt: "typo"}));
        api.presentTool("build", () => ({
          // @ts-expect-error The row is missing its required value.
          detail: {kind: "fields", rows: [{label: "private"}]},
        }));
        // @ts-expect-error A JavaScript extension can return a rejected promise.
        api.presentTool("build", () => Promise.reject(new Error("private")));
        api.presentTool("build", (_, next) => {
          const base = next();
          if (base) base.label = "discarded";
          throw new Error("private");
        });
      });
    },
    (id, reason) => {
      warnings.push(`${id}: ${reason}`);
    },
  );

  const live: ToolContext = {
    ...call,
    state: "running",
    isPartial: true,
    result: {
      isError: false,
      content: [{type: "text", text: "compiling"}],
      details: {onProgress() {}},
    },
  };
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(registry.resolve(live, theme), {
      label: "Build",
      target: "compiling",
    });
  }
  await Promise.resolve();
  assert.equal(warnings.length, 4);
  assert.ok(warnings.every((warning) => warning.startsWith("broken:")));
  assert.match(warnings.join("\n"), /\/targt/u);
  assert.ok(warnings.includes("broken: /detail/rows/0/value is required"));
  assert.doesNotMatch(warnings.join("\n"), /private/u);
});
