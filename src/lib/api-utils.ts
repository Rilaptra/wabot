import { Response } from "express";
import { JsonResponsePayload } from "./types";
import { Streamer } from "./interfaces";

/**
 * Mengirim response JSON yang terstandarisasi.
 * @param res - Objek Response dari Express.
 * @param status - Kode status HTTP.
 * @param payload - Data yang akan dikirim (data, message, error).
 * @returns Objek Response.
 */
export const JsonResponse = (
  res: Response,
  status: number,
  payload: JsonResponsePayload
) => {
  return res.status(status).json(payload);
};

/**
 * Memulai response untuk Server-Sent Events (SSE) streaming.
 * Fungsi ini mengatur header yang diperlukan dan mengembalikan object
 * untuk mengirim data (`send`) dan menutup koneksi (`close`).
 *
 * @param res - Objek Response dari Express.
 * @returns Sebuah objek Streamer dengan method `send` dan `close`.
 */
export const StreamResponse = (res: Response): Streamer => {
  // 1. Set header esensial untuk SSE
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders(); // Kirim header langsung ke client

  const send = (eventName: string, data: object | string) => {
    // Jangan coba menulis jika koneksi sudah ditutup
    if (res.writableEnded) {
      console.warn(
        "StreamResponse: Percobaan menulis ke stream yang sudah ditutup."
      );
      return;
    }

    // Format data sesuai standar SSE
    const dataString = typeof data === "string" ? data : JSON.stringify(data);
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${dataString}\n\n`); // Penting: Akhiri dengan dua newline
  };

  const close = (message?: string) => {
    if (res.writableEnded) {
      return; // Sudah ditutup, tidak perlu melakukan apa-apa
    }
    if (message) {
      // Kirim pesan perpisahan sebelum menutup
      send("close", { success: true, message });
    }
    res.end(); // Tutup koneksi stream
  };

  // 2. Handle jika client yang menutup koneksi duluan
  res.on("close", () => {
    console.log("StreamResponse: Koneksi ditutup oleh client.");
    res.end();
  });

  return { send, close };
};
