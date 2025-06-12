require("@babel/register")({
  extensions: [".js", ".jsx", ".ts", ".tsx"],
});
import { connectToWhatsApp, sock } from "./lib/socket";
import { Server } from "./lib/server";
import { generateLog, progressBar } from "./lib/utils";
import chalk from "chalk";

const timestamp = Date.now();
async function main() {
  sock.ready = false;
  progressBar(0, 3, timestamp, { title: "Starting Server API" });
  const server = new Server({ connection: "connecting" });

  progressBar(1, 3, timestamp, { title: "Loading WhatsApp Bot" });
  const botInstance = await connectToWhatsApp();

  progressBar(2, 3, timestamp, { title: "Starting Server" });
  Server.botInstance = botInstance;
  await server.start();

  progressBar(3, 3, timestamp, { title: "Starting Server!" });
  generateLog(
    { type: "info", system: "main" },
    chalk.green("Bot and Server started successfully!")
  );
  const shutdown = async (signal: string) => {
    generateLog(
      { type: "warn", system: "main" },
      `Menerima sinyal ${signal}. Memulai graceful shutdown...`
    );
    try {
      await server.stop();
      botInstance.end(new Error("Shutdown by " + signal));
      generateLog({ type: "warn", system: "main" }, "Sampai jumpa!");
      process.exit(0);
    } catch (err) {
      generateLog(
        { type: "error", system: "main" },
        "Gagal melakukan graceful shutdown:",
        err
      );
      process.exit(1);
    }
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  generateLog(
    { type: "error", system: "main" },
    "❌ Terjadi error fatal saat menjalankan aplikasi:",
    err
  );
  process.exit(1);
});
