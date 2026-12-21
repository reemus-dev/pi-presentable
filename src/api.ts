import type {ThemeColor} from "@earendil-works/pi-coding-agent";

/** Image blocks identify their position only. Pi retains the image data. */
export type ContentBlock = Readonly<{type: string; text?: string}>;

export type ToolContext = Readonly<{
  name: string;
  args: Readonly<Record<string, unknown>>;
  /** True when the full argument list is available, including on replay. */
  argsComplete: boolean;
  /** Pi has not finalized the result. Interrupted calls can stay partial. */
  isPartial: boolean;
  state: "queued" | "running" | "failed" | "done" | "cancelled" | "not run";
  cwd: string;
  result?: Readonly<{
    isError: boolean;
    content: readonly ContentBlock[];
    details?: unknown;
    durationMs?: number;
  }>;
  native: Readonly<{
    /** Label from the active tool definition, not its rendered heading. */
    label?: string;
    /** Presentable verified Pi's stock renderer, not just the tool name. */
    isStock: boolean;
    /** Pi's pending stock Edit preview, when available. */
    liveDiff?: string;
  }>;
}>;

export type MessageContext = Readonly<{
  customType: string;
  content: string | readonly ContentBlock[];
  details?: unknown;
  native: Readonly<{hasRenderer: boolean}>;
}>;

export type EntryContext = Readonly<{customType: string; data: unknown}>;

export type Target =
  | string
  | {kind: "path"; text: string}
  | {kind: "code"; text: string; language?: string};

export type CopySource = {
  label: string;
  /** Exact clipboard content. Only offer sources safe to reveal. */
  text: string;
  kind?: "command" | "script";
};

export type DiffLine =
  | {kind: "gap"}
  | {kind: "removed"; old: number; text: string}
  | {kind: "added"; next: number; text: string}
  | {kind: "context"; old: number; next: number; text: string};

export type FieldRow = {
  label: string;
  /** Shown above the value. */
  title?: string;
  value: string;
  /** Shown below the value. */
  detail?: string;
};

export type StructuredDetail =
  | {kind: "fields"; rows: readonly FieldRow[]; footer?: string}
  | {kind: "text"; text: string; tone?: "error"}
  | {kind: "markdown"; text: string}
  | {kind: "code"; text: string; language?: string; path?: string}
  | {kind: "diff"; path: string; lines: readonly DiffLine[]};

export type NoticeDetail = {kind: "none"} | {kind: "native"} | StructuredDetail;
export type ToolDetail =
  | NoticeDetail
  | {
      kind: "native-result";
      /** Unwrapped visible output for drag selection. */
      source?: string;
      /** Keep compact native warnings under folded result images. */
      compact?: boolean;
    };

type Heading = {
  label?: string;
  /** One terminal cell, or an empty string to omit the icon. */
  icon?: string;
  color?: ThemeColor;
  target?: Target;
  /** Replace the target while showing detail. Use "" to avoid repetition. */
  expandedTarget?: Target;
  /** Replaces duration on success unless the row shows diff counts. */
  note?: string;
  /** Omit for safe defaults or use [] to disable copy actions. */
  copy?: readonly CopySource[];
};

type Effects = {
  /** Explain a failure in the folded heading. Does not set execution state. */
  failure?: string;
  timeoutSeconds?: number;
  /** Successful calls contribute distinct paths to Work. */
  changedFiles?: readonly string[];
};

export type Child = Heading & {
  /** Stable and unique among siblings. */
  key: string;
  label: string;
  children?: readonly Child[];
  detail?: StructuredDetail;
} & (
    | {kind: "section"; resultImages?: boolean}
    | (Effects & {
        kind: "activity";
        state: ToolContext["state"];
        durationMs?: number;
        /** USD. Sections total the cost of descendant activities. */
        cost?: number;
      })
  );

export type ToolPresentation = Heading &
  Effects & {
    openPath?: string;
    /** Refine a failed result to a cancellation. */
    cancelled?: boolean;
    /** Recent output for the delayed preview of a folded running tool. */
    runningTail?: string;
    /** Omit to retain Pi's native content and controls. */
    detail?: ToolDetail;
    children?: readonly Child[];
  };

export type NoticePresentation = Heading & {
  openPath?: string;
  detail?: NoticeDetail;
} & (
    | {check?: never; outcome?: "neutral" | "passed" | "failed"}
    | {check: "turn" | "response"; outcome: "passed" | "failed"}
  );

/** Return undefined to decline. Call next() to decorate the next match. */
export type Presenter<Input, Output> = (
  input: Input,
  next: () => Output | undefined,
) => Output | undefined;

export type ToolPresenter = Presenter<ToolContext, ToolPresentation>;
export type MessagePresenter = Presenter<MessageContext, NoticePresentation>;
export type EntryPresenter = Presenter<EntryContext, NoticePresentation>;
type Names = string | readonly string[];

export type Presentable = {
  readonly icons: Readonly<
    Record<
      "lines" | "search" | "diff" | "write" | "shell" | "tool" | "code",
      string
    >
  >;
  presentTool(names: Names, present: ToolPresenter): void;
  presentMessage(types: Names, present: MessagePresenter): void;
  presentEntry(types: Names, present: EntryPresenter): void;
  /** Extract text blocks and remove terminal controls. */
  text(content: string | readonly ContentBlock[]): string;
};

/** Subscribe in your Pi extension factory and install synchronously. */
export type RegisterIntegration = (
  id: string,
  install: (api: Presentable) => void,
) => void;
