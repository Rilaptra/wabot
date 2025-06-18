import { Express, Request, Response } from "express";
import glob from "fast-glob";
import path from "path";
import { RouteModule } from "../../lib/types";
import { JsonResponse } from "../../lib/api-helpers.js";
import { generateLog } from "../utils/logger.js";
import { fileURLToPath, pathToFileURL } from "url";

const currentFilePath = fileURLToPath(import.meta.url);
const isDevelopment =
  currentFilePath.includes(path.join("src", "BE")) &&
  !currentFilePath.includes("dist");
/**
 * Mengubah path file menjadi URL endpoint untuk Express.
 * Contoh: 'src/api/bot/[slug]/route.ts' -> '/bot/:slug'
 * @param filePath - Path file route.
 * @returns URL endpoint yang sesuai.
 */
function pathToUrl(filePath: string): string {
  const rootDir = isDevelopment ? "src/FE/api" : "dist/src/FE/api"; // Menyesuaikan root directory
  const apiDir = path.resolve(process.cwd(), rootDir);
  const relativePath = path.relative(apiDir, filePath);

  // Mengambil direktori dari file route.ts
  const dirPath = path.dirname(relativePath);

  return ("/" + dirPath)
    .replace(/\\/g, "/") // Ganti backslash (Windows) dengan slash
    .replace(/\[\.\.\.([a-zA-Z0-9_]+)\]/g, "*") // Match [...slug] -> *
    .replace(/\[([a-zA-Z0-9_]+)\]/g, ":$1") // Match [slug] -> :slug
    .replace(/\/\.$/, "/"); // Handle root route case
}

/**
 * Membaca semua file `route.ts` di dalam direktori src/api,
 * dan mendaftarkannya sebagai endpoint di aplikasi Express.
 * @param app - Instance Express.
 */
export async function registerApiRoutes(app: Express): Promise<void> {
  generateLog(
    { type: "info", system: "registerApiRoutes" },
    "Mendaftarkan API routes..."
  );
  const searchPath = path
    .resolve(
      process.cwd(),
      isDevelopment ? "src/FE/api/**/route.ts" : "dist/src/FE/api/**/route.js"
    )
    .replace(/\\/g, "/");
  const routeFiles = await glob(searchPath);

  if (routeFiles.length === 0) {
    generateLog(
      { type: "info", system: "registerApiRoutes" },
      "Tidak ada API routes yang ditemukan."
    );
    return;
  }

  for (const file of routeFiles) {
    const url = pathToUrl(file);
    try {
      const module: RouteModule = await import(pathToFileURL(file).href);

      Object.keys(module).forEach((method) => {
        const handler = module[method.toUpperCase() as keyof RouteModule];
        if (typeof handler === "function") {
          const httpMethod = method.toLowerCase() as keyof Express;

          if (typeof app[httpMethod] === "function") {
            (app[httpMethod] as Function)(
              url,
              (req: Request, res: Response) => {
                try {
                  generateLog(
                    { type: "info", system: "registerApiRoutes" },
                    `[API] ${method.toUpperCase()} ${req.originalUrl}`
                  );
                  const context = { params: req.params, query: req.query };
                  // Menggunakan Promise.resolve untuk menangani handler sync dan async
                  Promise.resolve(handler(req, res, context)).catch((err) => {
                    generateLog(
                      { type: "error", system: "registerApiRoutes" },
                      `Error pada handler ${method.toUpperCase()} ${url}:`,
                      err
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
                    err
                  );
                  if (!res.headersSent) {
                    JsonResponse(res, 500, {
                      success: false,
                      message: "Internal Server Error",
                    });
                  }
                }
              }
            );
            generateLog(
              { type: "info", system: "registerApiRoutes" },
              `Terdaftar: ${method.toUpperCase()} ${url}`
            );
          }
        }
      });
    } catch (error) {
      generateLog(
        { type: "error", system: "registerApiRoutes" },
        `Gagal memuat route dari file: ${file}`,
        error
      );
    }
  }
  generateLog(
    { type: "info", system: "registerApiRoutes" },
    "Pendaftaran API routes selesai."
  );
}
