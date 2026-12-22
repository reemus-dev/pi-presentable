import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  type JsonObject,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import {createEditTool, SessionManager} from "@earendil-works/pi-coding-agent";

type Recorded = {
  name: string;
  args: JsonObject;
  result: Pick<ToolResultMessage, "content" | "details" | "durationMs"> & {
    isError?: boolean;
  };
};

export type History = ReturnType<typeof openHistory>;

/** Records a finished conversation for Pi to reopen. */
export function openHistory(path: string, home: string, project: string) {
  const session = SessionManager.open(path, home, project);
  const editor = createEditTool(project);

  return {
    ask(text: string) {
      session.appendMessage({
        role: "user",
        content: [fauxText(text)],
        timestamp: Date.now(),
      });
    },
    answer(text: string) {
      session.appendMessage(fauxAssistantMessage(text));
    },
    work(progress: string, ...recorded: Recorded[]) {
      const calls = recorded.map(({name, args}) => fauxToolCall(name, args));
      session.appendMessage(
        fauxAssistantMessage(
          progress ? [fauxText(progress), ...calls] : calls,
          {stopReason: "toolUse"},
        ),
      );
      for (const [index, {name, result}] of recorded.entries()) {
        const call = calls[index];
        if (!call) continue;
        session.appendMessage({
          role: "toolResult",
          toolName: name,
          toolCallId: call.id,
          timestamp: Date.now(),
          isError: false,
          ...result,
        });
      }
    },
    read(file: string): Recorded {
      const content = [fauxText(`Contents of ${file}`)];
      return {name: "read", args: {path: file}, result: {content}};
    },
    bash(command: string, durationMs: number, output: string): Recorded {
      const content = [fauxText(output)];
      return {name: "bash", args: {command}, result: {content, durationMs}};
    },
    /** Runs the real Edit tool, which computes the diff Pi stores. */
    async edit(
      file: string,
      oldText: string,
      newText: string,
    ): Promise<Recorded> {
      const args = {path: file, edits: [{oldText, newText}]};
      return {name: "edit", args, result: await editor.execute(file, args)};
    },
  };
}
