import chalk from "chalk";
import type { CallableWithSingleStringArg, LogEntry } from "../../lib/types";

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Jakarta",
});

const MAX_LOG_BUFFER = 200;
const logBuffer: LogEntry[] = [];
const logListeners = new Set<(entry: LogEntry) => void>();
let nextLogId = 1;

export function getRecentLogs(): LogEntry[] {
  return [...logBuffer];
}

export function onLog(listener: (entry: LogEntry) => void): () => void {
  logListeners.add(listener);
  return () => logListeners.delete(listener);
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/g, "");
}

function stringifyPart(part: unknown): string {
  if (typeof part === "string") return stripAnsi(part);
  if (part instanceof Error) return part.stack || part.message;
  try {
    return JSON.stringify(part);
  } catch {
    return String(part);
  }
}

export function generateLog(
  {
    type,
    eventName,
    system,
  }: {
    type: "info" | "error" | "warn" | "success" | "debug";
    eventName?: string;
    system?: string;
  },
  ...message: unknown[]
) {
  const colorForType: CallableWithSingleStringArg =
    type === "info"
      ? "cyan"
      : type === "error"
        ? "red"
        : type === "warn"
          ? "yellow"
          : type === "debug"
            ? "blue"
            : "green";

  const timeStr = timeFormatter.format(new Date());
  const formattedType = `[${chalk[colorForType](type.toUpperCase())}] ${chalk.gray(
    timeStr,
  )}`;
  const formattedEventName = eventName ? chalk.green.bold(eventName) : "";
  const formattedSystem = system ? chalk.magenta.bold(system) : "";

  const label = formattedEventName || formattedSystem;
  if (label) {
    console.log(formattedType, label, ...message);
  } else {
    console.log(formattedType, ...message);
  }

  const entry: LogEntry = {
    id: nextLogId++,
    timestamp: timeStr,
    type,
    source: eventName || system || "app",
    message: message.map(stringifyPart).join(" "),
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOG_BUFFER) {
    logBuffer.shift();
  }

  for (const listener of logListeners) {
    try {
      listener(entry);
    } catch {
      // Ignore broken listener
    }
  }
}

export function progressBar(
  current: number,
  total: number,
  timestamp: number,
  options: { length?: number; title?: string } = {},
) {
  const { length = 25, title = "Task" } = options;
  const elapsedMs = Date.now() - timestamp;
  const progress = Math.min(1, total > 0 ? current / total : 1);

  const filledLength = Math.round(length * progress);
  const emptyLength = length - filledLength;

  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600)
    .toString()
    .padStart(2, "0");
  const minutes = Math.floor((totalSeconds % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  const timeString = `${hours}:${minutes}:${seconds}`;

  const isComplete = progress >= 1;
  const filledBar = (isComplete ? chalk.green : chalk.magenta)(
    "━".repeat(filledLength),
  );
  const emptyBar = chalk.gray("━".repeat(emptyLength));
  const bar = `${filledBar}${emptyBar}`;

  const percentage = (isComplete ? chalk.green : chalk.magenta)(
    `${(progress * 100).toFixed(0)}%`,
  );

  generateLog(
    { type: "info", system: "progressBar" },
    `Processing ${chalk.yellow.bold(
      title,
    )}... ${bar} ${percentage} ${chalk.cyan(timeString)}`,
  );
}
