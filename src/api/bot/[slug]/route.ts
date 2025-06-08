import { ApiHandler } from "../../../lib/types";
import { JsonResponse } from "../../../lib/api-utils";
import { Server } from "../../../lib/server"; // Import instance server
import { connectToWhatsApp } from "../../../lib/socket";

// cara bikin response tapi stream gimana?
export const GET: ApiHandler = async (req, res, context) => {
  const { slug } = context.params;
  if (slug === "login") {
    if (Server.botState.connection === "open")
      return JsonResponse(res, 200, {
        success: true,
        message: "Status bot saat ini.",
        data: Server.botState, // INI CARA YANG BENAR
      });
    else {
      await connectToWhatsApp();
      return JsonResponse(res, 200, {
        success: true,
        message: "Status bot saat ini.",
        data: Server.botState, // INI CARA YANG BENAR
      });
    }
  }
  if (!req.bot) {
    return JsonResponse(res, 503, {
      success: false,
      message: "Bot instance tidak tersedia saat ini.",
      error: "Service Unavailable",
    });
  }
  switch (slug) {
    case "logout":
      try {
        await req.bot.logout("Logged out via API.");
        return JsonResponse(res, 200, {
          success: true,
          message: "Perintah logout bot telah berhasil.",
        });
      } catch (error) {
        return JsonResponse(res, 500, {
          success: false,
          message: "Gagal melakukan logout pada bot.",
          error: error,
        });
      }
    case "restart":
      console.log("Memicu restart bot via API...");
      // Non-blocking, biarkan response terkirim dulu
      return JsonResponse(res, 200, {
        success: true,
        message: "Perintah restart sedang diproses...",
      });
    default:
      return JsonResponse(res, 404, {
        success: false,
        message: `Aksi '${slug}' tidak ditemukan pada endpoint /api/bot/[slug]`,
      });
  }
};
