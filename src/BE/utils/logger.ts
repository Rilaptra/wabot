import chalk from "chalk";
import type { CallableWithSingleStringArg } from "../../lib/types";

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Jakarta",
});

/**
 * Logs a message to the console with a specific type and optional event name.
 */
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
          : "green";

  const formattedType = `[${chalk[colorForType](type.toUpperCase())}] ${chalk.gray(
    timeFormatter.format(new Date()),
  )}`;
  const formattedEventName = eventName ? chalk.green.bold(eventName) : "";
  const formattedSystem = system ? chalk.magenta.bold(system) : "";

  console.log(
    formattedType,
    formattedEventName || formattedSystem || message.shift(),
    ...message,
  );
}

/**
 * Menampilkan progress bar yang dioptimalkan di terminal.
 */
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
