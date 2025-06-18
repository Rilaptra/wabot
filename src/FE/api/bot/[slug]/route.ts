import { ConnectionState } from "@whiskeysockets/baileys";
import { sock, connectToWhatsApp } from "../../../../BE/core/bot.js";
import { Server } from "../../../../BE/core/server.js";
import { StreamResponse, JsonResponse } from "../../../../lib/api-helpers.js";
import { ApiHandler } from "../../../../lib/types";

export const GET: ApiHandler = async (req, res, context) => {
  const { slug } = context.params;

  // --- STREAMING ROUTES ---
  // Ditangani di luar switch-case utama karena siklus responsnya berbeda.
  // Mereka harus menghentikan eksekusi dengan `return;` setelah selesai.

  if (slug === "stream-login" || slug === "restart") {
    const streamer = StreamResponse(res);
    try {
      const action = slug === "restart" ? "Restarting" : "Connecting";
      streamer.send("status", { message: `${action} bot...` });

      // Jika restart, coba logout dulu dengan aman
      if (
        slug === "restart" &&
        Server.botState.connection === "open" &&
        req.bot
      ) {
        streamer.send("status", {
          message: "Current bot instance found, logging out...",
        });
        try {
          await req.bot.logout("Restarting via API");
          req.bot.end(new Error("Logout via API"));
        } catch (error) {}
        streamer.send("status", { message: "Logout successful." });
      }

      // Listener untuk memantau update koneksi secara real-time
      const connectionUpdateListener = (update: Partial<ConnectionState>) => {
        streamer.send("status", {
          connection: update.connection,
          message: `Connection status: ${update.connection}`,
        });

        if (update.qr) {
          streamer.send("qr", {
            qr: update.qr,
            message: "Please scan the QR code.",
          });
        }

        if (update.connection === "open") {
          streamer.send("done", {
            message: `Bot has successfully ${action.toLowerCase()}!`,
          });
          streamer.close("Process finished.");
        }
      };

      // Daftarkan listener ke event emitter Baileys
      sock.ev.on("connection.update", connectionUpdateListener);

      // Panggil fungsi koneksi (non-blocking)
      connectToWhatsApp().catch((err) => {
        throw err; // Lempar error untuk ditangkap di bawah
      });

      // Handle jika client menutup koneksi di tengah jalan
      req.on("close", () => {
        console.log(`Client disconnected, stopping ${slug} stream.`);
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "An unknown error occurred";
      console.error(`Error during ${slug} stream:`, error);
      streamer.send("error", {
        message: `Failed to ${slug} bot.`,
        error: errorMessage,
      });
      streamer.close();
    }

    // PENTING: Hentikan eksekusi di sini agar tidak lanjut ke logika JSON di bawah.
    return;
  }

  // --- STANDARD JSON ROUTES ---

  if (slug === "login") {
    if (Server.botState.connection === "open") {
      return JsonResponse(res, 200, {
        success: true,
        message: "Bot is currently connected.",
        data: Server.botState,
      });
    } else {
      // Endpoint ini sebaiknya tidak `await`, karena proses login butuh waktu.
      // Sarankan pengguna untuk menggunakan endpoint 'stream-login'.
      connectToWhatsApp(); // Mulai koneksi di background
      return JsonResponse(res, 202, {
        // 202 Accepted
        success: true,
        message:
          "Bot connection process has been initiated. Use /stream-login to see progress.",
        data: Server.botState,
      });
    }
  }

  // Middleware check setelah route publik
  if (!req.bot) {
    return JsonResponse(res, 503, {
      success: false,
      message: "Bot instance is not available at the moment.",
      error: "Service Unavailable",
    });
  }

  switch (slug) {
    case "logout":
      try {
        await req.bot.logout("Logged out via API.");
        req.bot.end(new Error("Logout via API"));
        return JsonResponse(res, 200, {
          success: true,
          message: "Logout command has been successful.",
        });
      } catch (error) {
        return JsonResponse(res, 500, {
          success: false,
          message: "Failed to logout the bot.",
          error: error,
        });
      }
    // Return sudah menghentikan eksekusi, jadi `break` tidak wajib

    default:
      return JsonResponse(res, 404, {
        success: false,
        message: `Action '${slug}' not found on endpoint /api/bot/[slug]`,
      });
  }
};
