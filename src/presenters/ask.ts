import {Type} from "typebox";
import {Compile} from "typebox/compile";
import type {Presentable} from "../api.js";

const Questions = Compile(
  Type.Array(
    Type.Object({
      header: Type.String({minLength: 1}),
      question: Type.String(),
      options: Type.Array(
        Type.Object({label: Type.String(), description: Type.String()}),
        {minItems: 2, maxItems: 4},
      ),
    }),
    {minItems: 1, maxItems: 4},
  ),
);

const Answer = Type.Object({
  questionIndex: Type.Integer({minimum: 0}),
  question: Type.String(),
  kind: Type.Union([
    Type.Literal("option"),
    Type.Literal("custom"),
    Type.Literal("multi"),
  ]),
  answer: Type.Union([Type.String(), Type.Null()]),
  selected: Type.Optional(Type.Array(Type.String())),
  preview: Type.Optional(Type.String()),
  notes: Type.Optional(Type.String()),
});

const Receipt = Compile(
  Type.Object({
    cancelled: Type.Boolean(),
    answers: Type.Array(Answer, {maxItems: 4}),
    globalNote: Type.Optional(Type.String()),
  }),
);

function optionLabel(text: string) {
  return text.replace(/\s*\(Recommended\)$/u, "");
}

function answerLines(answer: Type.Static<typeof Answer>) {
  const {kind, selected, preview, notes} = answer;
  const picks = kind === "multi" ? (selected ?? []).map(optionLabel) : [];
  if (answer.answer) {
    picks.push(
      kind === "option" ? optionLabel(answer.answer) : `"${answer.answer}"`,
    );
  }
  const lines: string[] = [];
  if (preview) {
    for (const line of preview.split("\n")) {
      if (!line.startsWith("```")) lines.push(`│ ${line}`);
    }
  }
  if (notes) lines.push(`✎ ${notes}`);
  return {value: picks.join(", ") || "(no input)", detail: lines.join("\n")};
}

export function ask(api: Presentable) {
  api.presentTool(
    "ask_user_question",
    ({native, args, result, isPartial, state}) => {
      const {questions} = args;
      if (native.label !== "Ask User Question" || !Questions.Check(questions)) {
        return;
      }

      const target = api.text(questions.map(({header}) => header).join(" · "));
      const label = "Question";
      const details = result?.details;
      if (isPartial || state !== "done" || result?.isError) {
        return {label, target, detail: {kind: "native-result"}};
      }
      if (!Receipt.Check(details)) return {label, target};

      if ("error" in details) {
        if (typeof details.error !== "string" || !details.error) {
          return {label, target};
        }
        return {label, target, note: "✗", detail: {kind: "native-result"}};
      }

      // Cancelled receipts may still contain drafts. rpiv never displays them.
      if (details.cancelled) {
        const note = "✗ no answer";
        return {label, target, note, detail: {kind: "text", text: note}};
      }

      const answers = new Map<number, ReturnType<typeof answerLines>>();
      for (const answer of details.answers) {
        const index = answer.questionIndex;
        if (
          answers.has(index) ||
          questions[index]?.question !== answer.question
        ) {
          return {label, target};
        }
        answers.set(index, answerLines(answer));
      }
      const multiple = questions.length > 1;
      const rows = questions.map(({header, question}, index) => {
        const answer = answers.get(index);
        return {
          label: multiple ? header : "✓",
          title: question,
          value: answer?.value ?? "not answered",
          detail: answer?.detail,
        };
      });
      const footer = details.globalNote ? `✎ ${details.globalNote}` : undefined;
      return {
        label,
        target,
        note: "✓",
        detail: {kind: "fields", rows, footer},
      };
    },
  );
}
