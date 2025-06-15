import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// src/lib/utils.client.ts

// File ini HANYA berisi fungsi yang aman untuk browser.
// Tidak boleh ada import 'fs', 'path', 'child_process', 'sharp', dll.

/**
 * Contoh fungsi yang aman untuk client.
 * @param bytes Ukuran dalam bytes
 * @param decimals Jumlah desimal
 * @returns String ukuran yang sudah diformat (e.g., "1.23 MB")
 */
export function formatBytes(bytes: number, decimals = 2): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + " " + sizes[i];
}

// Tambahkan fungsi client-side lain di sini jika perlu.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
