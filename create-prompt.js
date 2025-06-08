const fs = require("fs");
const path = require("path");

function dirToObjectSync(startPath) {
  const result = {};
  try {
    const items = fs.readdirSync(startPath, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(startPath, item.name);
      if (item.isDirectory()) {
        result[item.name] = dirToObjectSync(fullPath);
      } else {
        result[item.name] = fullPath.split(path.sep).join("/");
      }
    }
  } catch (error) {
    // Tidak mencetak error di sini, biarkan pemanggil yang menangani.
    // Jika path tidak ada, ia akan melempar error.
    return null;
  }
  return result;
}

// --- Logika Utama ---
try {
  const srcDir = "src";
  const promptFilePath = "prompt.json";

  let existingPrompt = require("./prompt.json");
  if (fs.existsSync(promptFilePath)) {
    try {
      existingPrompt = JSON.parse(fs.readFileSync(promptFilePath, "utf-8"));
    } catch (e) {
      console.log(`Info: ${promptFilePath} rusak. Akan dibuat ulang.`);
    }
  }

  const currentDirObject = dirToObjectSync(srcDir);
  const hasChanged =
    JSON.stringify(currentDirObject) !== JSON.stringify(existingPrompt);

  if (!hasChanged) {
    console.log("Struktur file tidak berubah. Membuat prompt.md...");
    const prompt = existingPrompt;
    const files = [
      prompt.lib["interfaces.ts"],
      prompt.lib["utils.ts"],
      prompt.commands.chat.user["gif.ts"],
      prompt.commands.chat.user["sticker.ts"],
    ];

    let template = "";
    for (const file of files) {
      template += `// ${file}\n\`\`\`${file.match(/.*\.(\w+)$/)[1]}\n`;
      template += fs.readFileSync(file, "utf-8");
      template += "\n```\n\n";
    }
    fs.writeFileSync("prompt.md", template);
    console.log("prompt.md berhasil dibuat dan prompt.json telah direset.");
    console.log("Membuka prompt.md...");
  } else {
    console.log("Struktur file berubah. Memperbarui prompt.json...");
    fs.writeFileSync(promptFilePath, JSON.stringify(currentDirObject, null, 2));
    console.log("prompt.json berhasil diperbarui.");
  }
} catch (error) {
  console.error("Terjadi error pada skrip:", error.message);
}
