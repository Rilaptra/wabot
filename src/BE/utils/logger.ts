import chalk from "chalk";
import { CallableWithSingleStringArg } from "../../lib/types"; // Assuming types.ts will be merged into src/lib/types/index.ts

/**
 * Logs a message to the console with a specific type and optional event name.
 *
 * @param {Object} options - The options for logging the message.
 * @param {string} options.type - The type of log message, which can be "info", "error", "warn", "success", or "debug".
 * @param {string} [options.eventName] - An optional event name to include in the log.
 * @param {...any} message - The message(s) to log.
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
  ...message: any[]
) {
  const logContent = {
    type: "",
    eventName: "",
    system: "",
    message: "",
  };

  const colorForType: CallableWithSingleStringArg =
    type == "info"
      ? "cyan"
      : type == "error"
      ? "red"
      : type == "warn"
      ? "yellow"
      : "green";

  logContent.type = `[${chalk[colorForType](type.toUpperCase())}] ${chalk.gray(
    chalk.gray(
      new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
        timeZone: "Asia/Jakarta",
      }).format(new Date())
    )
  )}`;
  logContent.eventName = eventName ? `${chalk.green.bold(eventName)}` : "";
  logContent.system = system ? `${chalk.magenta.bold(system)}` : "";
  console.log(
    logContent.type,
    logContent.eventName || logContent.system || message.shift(),
    ...message
  );
}

/**
 * Menampilkan progress bar yang dioptimalkan di terminal.
 * @param current - Nilai saat ini.
 * @param total - Nilai total untuk mencapai 100%.
 * @param timestamp - Waktu mulai proses (misal, Date.now() saat mulai).
 * @param options - Opsi tambahan seperti panjang bar dan judul.
 */
export function progressBar(
  current: number,
  total: number,
  timestamp: number,
  options: { length?: number; title?: string } = {}
) {
  const { length = 25, title = "Task" } = options;
  const elapsedMs = Date.now() - timestamp;
  const progress = Math.min(1, current / total);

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
    "━".repeat(filledLength)
  );
  const emptyBar = chalk.gray("━".repeat(emptyLength));
  const bar = `${filledBar}${emptyBar}`;

  const percentage = (isComplete ? chalk.green : chalk.magenta)(
    `${(progress * 100).toFixed(0)}%`
  );

  generateLog(
    { type: "info", system: "progressBar" },
    `Processing ${chalk.yellow.bold(
      title
    )}... ${bar} ${percentage} ${chalk.cyan(timeString)}`
  );
}
