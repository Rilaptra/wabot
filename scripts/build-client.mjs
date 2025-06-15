// scripts/build-client.mjs

import esbuild from "esbuild";
import fastGlob from "fast-glob";
import tsconfigPaths from "";

// Cek apakah mode production untuk proses minifikasi
const isProduction = process.env.NODE_ENV === "production";

async function buildClientFiles() {
  console.log("🚀 Starting to build client-side pages...");

  // 1. Cari semua file .tsx di dalam src/pages
  const entryPoints = await fastGlob("src/pages/**/*.tsx");

  if (entryPoints.length === 0) {
    console.log("🟡 No client pages found to build.");
    return;
  }

  console.log(`Found ${entryPoints.length} page(s):`, entryPoints);

  const shouldWatch = process.argv.includes("--watch");

  try {
    const context = await esbuild.context({
      // Gunakan .context() untuk watch
      entryPoints,
      bundle: true,
      minify: isProduction,
      sourcemap: !isProduction,
      plugins: [tsconfigPaths({ tsconfig: "./tsconfig.json" })],
      outdir: "public/build",
      format: "esm",
      splitting: true,
      outbase: "src/pages",
      entryNames: "[name]",
    });

    if (shouldWatch) {
      await context.watch();
      console.log("👀 Watching for changes in client pages...");
    } else {
      await context.rebuild();
      await context.dispose();
      console.log("✅ Client-side build successful!");
    }
  } catch (error) {
    console.error("❌ Client-side build failed:", error);
    process.exit(1);
  }
}

buildClientFiles();
