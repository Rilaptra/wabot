import { Response } from "express";
import { JsonResponsePayload } from "./types";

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
