import fs from "node:fs";
import path from "node:path";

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
  } catch {
    return null;
  }
  return result;
}

try {
  const srcDir = "src";
  const promptFilePath = "prompt.json";

  let existingPrompt = null;
  if (fs.existsSync(promptFilePath)) {
    try {
      existingPrompt = JSON.parse(fs.readFileSync(promptFilePath, "utf-8"));
    } catch {
      console.log(`Info: ${promptFilePath} rusak. Akan dibuat ulang.`);
    }
  }

  const currentDirObject = dirToObjectSync(srcDir);
  const hasChanged =
    JSON.stringify(currentDirObject) !== JSON.stringify(existingPrompt);

  if (!hasChanged && existingPrompt?.lib) {
    console.log("Struktur file tidak berubah. Membuat prompt.md...");
    const prompt = existingPrompt;
    const files = [
      prompt.lib["server.ts"],
      prompt.lib["interfaces.ts"],
      prompt.lib["types.ts"],
    ].filter(Boolean);

    let template = "";
    for (const file of files) {
      const ext = file.match(/.*\.(\w+)$/)?.[1] || "";
      template += `// ${file}\n\`\`\`${ext}\n`;
      template += fs.readFileSync(file, "utf-8");
      template += "\n```\n\n";
    }
    fs.writeFileSync("prompt.md", template);
    console.log("prompt.md berhasil dibuat.");
  } else {
    console.log("Struktur file berubah. Memperbarui prompt.json...");
    fs.writeFileSync(promptFilePath, JSON.stringify(currentDirObject, null, 2));
    console.log("prompt.json berhasil diperbarui.");
  }
} catch (error) {
  console.error("Terjadi error pada skrip:", error.message);
}
