import { MessageCommands } from "../../../lib/interfaces";
import { sock } from "../../../lib/socket";
import { downloadMediaMessage } from "@whiskeysockets/baileys";
import { downloadFromUrl, findMedia, findSticker } from "../../../lib/utils";
import { spawn } from "child_process";

type InputType = "video" | "sticker";

/**
 * Converts a video buffer (MP4) or animated sticker buffer (WebP) to a GIF buffer using ffmpeg.
 * This function uses different arguments based on the input type for optimal results.
 * @param inputBuffer The media data as a Buffer.
 * @param type The type of the input media ('video' or 'sticker').
 * @returns A Promise that resolves with the GIF data as a Buffer.
 */
function convertToGif(inputBuffer: Buffer, type: InputType): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let ffmpegArgs: string[];

    if (type === "video") {
      // For video, we use a high-quality filtergraph that generates a palette on-the-fly.
      // This creates much better-looking and smoothly animated GIFs.
      // 1. split[s0][s1]: Splits the video stream into two identical copies.
      // 2. [s0]palettegen[p]: Generates a 256-color palette from the first copy.
      // 3. [s1][p]paletteuse: Applies that generated palette to the second copy.
      ffmpegArgs = [
        "-i",
        "pipe:0",
        "-vf",
        "fps=15,scale=320:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
        "-f",
        "gif",
        "pipe:1",
      ];
    } else {
      // type === 'sticker'
      // For animated WebP (stickers), we must explicitly tell ffmpeg the input format.
      // Otherwise, it fails to decode the animation stream when piped.
      ffmpegArgs = [
        "-f",
        "webp_pipe", // Explicitly define input format for piped WebP
        "-i",
        "pipe:0",
        "-vf",
        "fps=15,scale=320:-1:flags=lanczos",
        "-f",
        "gif",
        "pipe:1",
      ];
    }

    const ffmpeg = spawn("ffmpeg", ffmpegArgs);

    const chunks: Buffer[] = [];
    let errorOutput = "";

    ffmpeg.stdin.write(inputBuffer);
    ffmpeg.stdin.end();

    ffmpeg.stdout.on("data", (chunk) => chunks.push(chunk));
    ffmpeg.stderr.on("data", (data) => (errorOutput += data.toString()));

    ffmpeg.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        console.error("ffmpeg stderr:", errorOutput);
        // We now use a more generic error code for the reject
        reject(
          new Error(`ffmpeg process exited with code ${code}: ${errorOutput}`)
        );
      }
    });

    ffmpeg.on("error", (err) => {
      reject(
        new Error(
          `Failed to spawn ffmpeg: ${err.message}. Is ffmpeg installed and in your PATH?`
        )
      );
    });
  });
}

export default {
  name: "gif",
  description:
    "Converts a video, animated sticker, or a video URL into an animated GIF.",
  aliases: ["togif"],
  isAdminCommand: false,
  usage: ".gif (reply to video/animated sticker)\n.gif <video URL>",
  async execute(message, args, chat) {
    let inputBuffer: Buffer | null = null;
    let sourceType: InputType | null = null;

    const urlRegex = /^(https?:\/\/[^\s$.?#].[^\s]*)$/i;
    const urlProvided = args[0] && urlRegex.test(args[0]);

    try {
      if (urlProvided) {
        await sock.sendMessage(chat.id, {
          text: "> _Downloading from URL..._ 🌐",
        });
        try {
          inputBuffer = await downloadFromUrl(args[0]);
          sourceType = "video"; // Assume URL points to a video
        } catch (urlError) {
          console.error("URL download error:", urlError);
          return await sock.sendMessage(
            chat.id,
            {
              text: "> _Failed to download from the provided URL. Please check the link._",
            },
            { quoted: message }
          );
        }
      } else {
        const videoMessage = await findMedia(message);
        if (videoMessage?.message?.videoMessage) {
          sourceType = "video";
          inputBuffer = (await downloadMediaMessage(
            videoMessage,
            "buffer",
            {}
          )) as Buffer;
        } else {
          const stickerMessage = await findSticker(message);
          if (stickerMessage?.message?.stickerMessage?.isAnimated) {
            sourceType = "sticker";
            inputBuffer = (await downloadMediaMessage(
              stickerMessage,
              "buffer",
              {}
            )) as Buffer;
          } else if (stickerMessage) {
            return await sock.sendMessage(
              chat.id,
              { text: "> _The replied sticker is not animated._" },
              { quoted: message }
            );
          }
        }
      }

      if (!inputBuffer || !sourceType) {
        return await sock.sendMessage(
          chat.id,
          {
            text: `> _Please reply to a video/animated sticker or provide a valid video URL._\n\n*Usage:*\n${this.usage}`,
          },
          { quoted: message }
        );
      }

      const sourceName =
        sourceType === "video" ? "Video/URL" : "Animated Sticker";
      await sock.sendMessage(chat.id, {
        text: `> _Found ${sourceName}. Converting to GIF, please wait..._ 🎬`,
      });

      const gifBuffer = await convertToGif(inputBuffer, sourceType);

      await sock.sendMessage(
        chat.id,
        {
          video: gifBuffer,
          gifPlayback: true,
          caption: "> _Here's your GIF!_ ✅",
        },
        { quoted: message }
      );
    } catch (error) {
      console.error("GIF command error:", error);
      await sock.sendMessage(
        chat.id,
        {
          text: "> _An error occurred during the conversion process. Make sure ffmpeg is installed and the media is not corrupted._",
        },
        { quoted: message }
      );
    }
  },
} as MessageCommands;
