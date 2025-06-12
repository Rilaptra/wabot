// src/lib/page-router.ts

import { Router } from "express";
import { renderReactPage } from "./page-handler";
import { Server } from "./server";

const router = Router();

// Rute untuk halaman utama (nanti bisa dibuat)
router.get("/", (req, res) => {
  res.send(`
    <h1>Welcome to Wabot-React!</h1>
    <p>Bot Status: <strong>${
      Server.getStatus().botState.connection
    }</strong></p>
    <p>Try navigating to <a href="/image-converter">/image-converter</a></p>
  `);
});

// Rute untuk halaman Image Converter
router.get("/image-converter", (req, res) => {
  const botStatus = Server.getStatus().botState.connection;
  renderReactPage(res, "image-converter", {
    initialBotStatus: botStatus,
  });
});

export default router;
