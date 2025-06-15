// src/lib/page-handler.ts

import { Response } from "express";
import fs from "fs/promises";
import path from "path";
import React from "react";
import ReactDOMServer from "react-dom/server";

const isProduction = process.env.NODE_ENV === "production";
const pageCache = new Map<string, string>(); // Cache sederhana untuk production

/**
 * Merender halaman React (.tsx) menjadi string HTML lengkap.
 * @param res Objek Response Express
 * @param pageName Nama file halaman di dalam src/pages (tanpa ekstensi .tsx)
 * @param props Properti yang akan di-pass ke komponen React
 */
export async function renderReactPage(
  res: Response,
  pageName: string,
  props: Record<string, any> = {}
) {
  try {
    // Cek cache dulu jika di environment production
    if (isProduction && pageCache.has(pageName)) {
      console.log(`[PageHandler] Serving cached page: ${pageName}`);
      return res.status(200).send(pageCache.get(pageName));
    }

    const componentPath = path.join(
      process.cwd(),
      "src",
      "pages",
      `${pageName}.tsx`
    );

    // Menggunakan require untuk mendapatkan komponen React.
    const { default: PageComponent } = require(componentPath);

    const appHtml = ReactDOMServer.renderToString(
      React.createElement(PageComponent, props)
    );

    const templatePath = path.join(process.cwd(), "public", "template.html");
    let html = await fs.readFile(templatePath, "utf-8");

    html = html.replace("", appHtml);
    const clientScript = `<script src="/public/build/${pageName}.js" defer></script>`;
    html = html.replace("", clientScript);

    if (isProduction) {
      pageCache.set(pageName, html);
    }

    return res.status(200).send(html);
  } catch (error: any) {
    console.error(`[PageHandler] Gagal merender halaman ${pageName}:`, error);
    // Jika error, panggil handler 404/500 atau kirim response error
    return res
      .status(500)
      .send(
        `<h1>Error 500</h1><p>Gagal merender halaman.</p><pre>${error.stack}</pre>`
      );
  }
}
