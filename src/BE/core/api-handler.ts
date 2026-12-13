import type { Express, Request, Response } from "express";
import path from "node:path";
import type { RouteModule } from "../../lib/types";
import { JsonResponse } from "../../lib/api-helpers";
import { generateLog } from "../utils/logger";

const API_DIR = path.resolve(import.meta.dir, "../../FE/api");

/**
 * Mengubah path file relatif menjadi URL endpoint untuk Express.
 * Contoh: 'bot/[slug]/route.ts' -> '/bot/:slug'
 */
function pathToUrl(relativeFilePath: string): string {
  const dirPath = path.dirname(relativeFilePath);

  return ("/" + dirPath)
    .replace(/\\/g, "/")
    .replace(/\[\.\.\.([a-zA-Z0-9_]+)\]/g, "*")
    .replace(/\[([a-zA-Z0-9_]+)\]/g, ":$1")
    .replace(/\/\.$/, "/");
}

/**
 * Memindai semua file `route.ts` di dalam direktori src/FE/api menggunakan Bun.Glob,
 * dan mendaftarkannya sebagai endpoint di aplikasi Express.
 */
export async function registerApiRoutes(app: Express): Promise<void> {
  generateLog(
    { type: "info", system: "registerApiRoutes" },
    "Mendaftarkan API routes...",
  );

  const glob = new Bun.Glob("**/route.ts");
  const routeFiles: string[] = [];

  try {
    for await (const relFile of glob.scan({ cwd: API_DIR })) {
      routeFiles.push(relFile);
    }
  } catch (error) {
    generateLog(
      { type: "warn", system: "registerApiRoutes" },
      `Direktori API tidak ditemukan di ${API_DIR}:`,
      error,
    );
    return;
  }

  if (routeFiles.length === 0) {
    generateLog(
      { type: "info", system: "registerApiRoutes" },
      "Tidak ada API routes yang ditemukan.",
    );
    return;
  }

  for (const relFile of routeFiles) {
    const fullPath = path.join(API_DIR, relFile);
    const url = pathToUrl(relFile);

    try {
      const module = (await import(fullPath)) as RouteModule;

      for (const method of Object.keys(module)) {
        const handler = module[method.toUpperCase() as keyof RouteModule];
        if (typeof handler !== "function") continue;

        const httpMethod = method.toLowerCase() as keyof Express;
        if (typeof app[httpMethod] !== "function") continue;

        (app[httpMethod] as Function)(url, (req: Request, res: Response) => {
          try {
            generateLog(
              { type: "info", system: "registerApiRoutes" },
              `[API] ${method.toUpperCase()} ${req.originalUrl}`,
            );
            const params: Record<string, string> = {};
            for (const [k, v] of Object.entries(req.params)) {
              params[k] = Array.isArray(v) ? v.join("/") : String(v);
            }
            const context = { params, query: req.query };
            Promise.resolve(handler(req, res, context)).catch((err) => {
              generateLog(
                { type: "error", system: "registerApiRoutes" },
                `Error pada handler ${method.toUpperCase()} ${url}:`,
                err,
              );
              if (!res.headersSent) {
                JsonResponse(res, 500, {
                  success: false,
                  message: "Internal Server Error",
                });
              }
            });
          } catch (err) {
            generateLog(
              { type: "error", system: "registerApiRoutes" },
              `Error sinkron pada ${method.toUpperCase()} ${url}:`,
              err,
            );
            if (!res.headersSent) {
              JsonResponse(res, 500, {
                success: false,
                message: "Internal Server Error",
              });
            }
          }
        });

        generateLog(
          { type: "info", system: "registerApiRoutes" },
          `Terdaftar: ${method.toUpperCase()} ${url}`,
        );
      }
    } catch (error) {
      generateLog(
        { type: "error", system: "registerApiRoutes" },
        `Gagal memuat route dari file: ${fullPath}`,
        error,
      );
    }
  }

  generateLog(
    { type: "info", system: "registerApiRoutes" },
    "Pendaftaran API routes selesai.",
  );
}
