// babel.config.js

module.exports = {
  presets: [
    // Mengubah sintaks JavaScript modern menjadi yang kompatibel
    ["@babel/preset-env", { targets: { node: "current" } }],
    // Mengubah JSX menjadi fungsi JavaScript
    ["@babel/preset-react", { runtime: "automatic" }],
    // Memahami dan mengubah TypeScript
    "@babel/preset-typescript",
  ],
};
