// tailwind.config.ts

import type { Config } from "tailwindcss";

const config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      // Kamu bisa tambahkan custom theme di sini jika perlu
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;

export default config;
