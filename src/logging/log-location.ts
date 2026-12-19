// log-location.ts
// Where a log line was written: "src/path:lineno", for example "src/orders/order-service.ts:42" (the full path when the file is not under a src folder).
// Read from the call stack (the first frame outside the logger), so it costs one stack capture per written log.

const LOGGER_FILE = "/logging/app-logger.ts";

const FRAME_WITH_NAME = /^\s*at\s+(.+?)\s+\((.+):(\d+):\d+\)$/;

const FRAME_WITHOUT_NAME = /^\s*at\s+(.+):(\d+):\d+$/;

type StackFrame = { method: string; file: string; line: string };

function parseFrame(text: string): StackFrame | null {
  const named = FRAME_WITH_NAME.exec(text);
  if (named !== null) {
    return { method: named[1] ?? "", file: named[2] ?? "", line: named[3] ?? "" };
  }
  const plain = FRAME_WITHOUT_NAME.exec(text);
  if (plain !== null) {
    return { method: "", file: plain[1] ?? "", line: plain[2] ?? "" };
  }
  return null;
}

function formatFrame(frame: StackFrame): string {
  const cleanFile = frame.file.replace(/^file:\/\//, "");
  const srcIndex = cleanFile.indexOf("/src/");
  const shortFile = srcIndex === -1 ? cleanFile : cleanFile.slice(srcIndex + 1);
  return `${shortFile}:${frame.line}`;
}

/** "src/path:lineno" of the code that called the logger; undefined when it cannot be read. */
export function readLogLocation(): string | undefined {
  const stack = new Error().stack;
  if (stack === undefined) {
    return undefined;
  }
  const allLines = stack.split("\n");
  const lines = allLines.slice(1);
  for (const text of lines) {
    const frame = parseFrame(text);
    if (frame === null || frame.file.endsWith(LOGGER_FILE) || frame.file.endsWith("/logging/log-location.ts")) {
      continue;
    }
    return formatFrame(frame);
  }
  return undefined;
}
