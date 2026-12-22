import {Worker} from "node:worker_threads";

export type ThumbnailStrip = {
  width: number;
  height: number;
  tiles: readonly {
    data: string;
    orientation: number;
    x: number;
    width: number;
    height: number;
  }[];
};

/** One visible strip at a time. The caller bounds sources and canvas sizes. */
export class ThumbnailWorker {
  private worker?: Worker;
  private pending?: (png?: string) => void;
  private disposed = false;
  private idle?: NodeJS.Timeout;
  private stopping?: Promise<number>;

  async compose(
    width: number,
    height: number,
    tiles: ThumbnailStrip["tiles"],
  ): Promise<string | undefined> {
    clearTimeout(this.idle);
    // Pi also serializes worker shutdown on macOS (pi#10695).
    await this.stopping;
    if (this.disposed || this.pending) return undefined;

    const {promise, resolve} = Promise.withResolvers<string | undefined>();
    this.pending = resolve;
    const timeout = setTimeout(() => this.stop(), 10_000).unref();

    try {
      this.worker ??= this.start();
      const strip: ThumbnailStrip = {width, height, tiles};
      this.worker.postMessage(strip, []);
      return await promise;
    } catch {
      this.stop();
      return undefined;
    } finally {
      clearTimeout(timeout);
      this.pending = undefined;
      // Release the WASM heap after a burst of image reads.
      if (this.worker) {
        this.idle = setTimeout(() => this.stop(), 15_000).unref();
      }
    }
  }

  private start() {
    const worker = new Worker(
      new URL("./thumbnail-worker.mjs", import.meta.url),
      {
        execArgv: [],
        // Keep decoder diagnostics out of Pi's terminal.
        stderr: true,
        stdout: true,
      },
    );

    worker.on("message", (png: unknown) => {
      // Node can also send watch notifications through this channel.
      if (this.worker === worker && typeof png === "string") {
        this.pending?.(png);
      }
    });

    const failed = () => {
      if (this.worker === worker) this.stop();
    };
    worker.on("error", failed);
    worker.on("exit", failed);
    worker.unref();
    return worker;
  }

  private stop() {
    clearTimeout(this.idle);
    if (this.worker) this.stopping = this.worker.terminate();
    this.worker = undefined;
    this.pending?.();
  }

  dispose() {
    this.disposed = true;
    this.stop();
  }
}
