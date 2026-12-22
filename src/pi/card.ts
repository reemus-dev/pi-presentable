import {Type} from "typebox";
import {Compile} from "typebox/compile";

export const Card = Compile(
  Type.Object({
    toolName: Type.String(),
    toolCallId: Type.String(),
    toolDefinition: Type.Optional(
      Type.Object({
        name: Type.Optional(Type.String()),
        label: Type.Optional(Type.String()),
        renderShell: Type.Optional(Type.String()),
        renderCall: Type.Optional(Type.Unknown()),
        renderResult: Type.Optional(Type.Unknown()),
      }),
    ),
    isPartial: Type.Boolean(),
    executionStarted: Type.Boolean(),
    argsComplete: Type.Optional(Type.Boolean()),
    cwd: Type.Optional(Type.String()),
    expanded: Type.Boolean(),
    result: Type.Optional(
      Type.Object({
        isError: Type.Boolean(),
        durationMs: Type.Optional(Type.Number()),
        content: Type.Array(
          Type.Object({
            type: Type.String(),
            text: Type.Optional(Type.String()),
          }),
        ),
        details: Type.Optional(Type.Unknown()),
      }),
    ),
  }),
);

export type CardFields = ReturnType<typeof Card.Parse>;
