/**
 * A minimal MCP server with one tool. It knows nothing about Pi or Presentable,
 * so the image shows how an unfamiliar server looks.
 */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createInterface} from "node:readline";
import {type Static, Type} from "typebox";
import {Value} from "typebox/value";

const Request = Type.Object({
  id: Type.Optional(Type.Integer()),
  method: Type.String(),
  params: Type.Optional(
    Type.Object({protocolVersion: Type.Optional(Type.String())}),
  ),
});

const TOOLS = {
  screenshot: {
    properties: {browser: {type: "string"}, page: {type: "string"}},
    run: () =>
      ["coast", "summit", "lake"].map((name) => ({
        type: "image",
        mimeType: "image/webp",
        data: readFileSync(
          join(import.meta.dirname, `prints/${name}.webp`),
          "base64",
        ),
      })),
  },
  close: {
    properties: {id: {type: "number"}},
    run: () => [{type: "text", text: "Closed #42"}],
  },
};

const name = process.argv[2] === "close" ? "close" : "screenshot";
const {properties, run} = TOOLS[name];

function respond({method, params}: Static<typeof Request>) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: params?.protocolVersion,
        capabilities: {tools: {}},
        serverInfo: {name, version: "1.0.0"},
      };
    case "tools/list":
      return {tools: [{name, inputSchema: {type: "object", properties}}]};
    case "tools/call":
      return {content: run()};
    default:
      return {};
  }
}

for await (const line of createInterface({input: process.stdin})) {
  const request = Value.Parse(Request, JSON.parse(line));
  if (request.id === undefined) continue;
  const response = {jsonrpc: "2.0", id: request.id, result: respond(request)};
  process.stdout.write(`${JSON.stringify(response)}\n`);
}
