// src/index.ts

import * as dotenv from "dotenv";
import { connectToWhatsApp } from "./lib/socket";
dotenv.config();

connectToWhatsApp().catch(console.error);
