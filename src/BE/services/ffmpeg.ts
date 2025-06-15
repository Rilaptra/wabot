import { spawn } from "child_process";

/**
 * Converts a video buffer (MP4, WEBP, etc.) to a GIF buffer using ffmpeg.
 * @param inputBuffer The video data as a Buffer.
 * @returns A Promise that resolves with the GIF data as a Buffer.
 */
export function convertToGif(inputBuffer: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // ffmpeg arguments for converting to a high-quality, reasonably-sized GIF.
    // -i pipe:0: Read input from stdin.
    // -vf "fps=18,scale=320:-1:flags=lanczos": Video filter. Set FPS to 15, scale width to 320px (maintaining aspect ratio), use high-quality lanczos scaler.
    // -f gif: Force output format to GIF.
    // pipe:1: Write output to stdout.
    const ffmpegArgs = [
      "-i",
      "pipe:0",
      "-vf",
      "fps=15,scale=320:-1:flags=lanczos",
      "-f",
      "gif",
      "pipe:1",
    ];

    const ffmpeg = spawn("ffmpeg", ffmpegArgs);

    const chunks: Buffer[] = [];
    let errorOutput = "";

    // Pipe the input buffer to ffmpeg's stdin
    ffmpeg.stdin.write(inputBuffer);
    ffmpeg.stdin.end();

    // Collect the output GIF data from stdout
    ffmpeg.stdout.on("data", (chunk) => {
      chunks.push(chunk);
    });

    // Collect any error messages
    ffmpeg.stderr.on("data", (data) => {
      errorOutput += data.toString();
    });

    // Handle process exit
    ffmpeg.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        console.error("ffmpeg stderr:", errorOutput);
        reject(
          new Error(`ffmpeg process exited with code ${code}: ${errorOutput}`)
        );
      }
    });

    // Handle spawn errors (e.g., ffmpeg not found)
    ffmpeg.on("error", (err) => {
      reject(
        new Error(
          `Failed to spawn ffmpeg: ${err.message}. Is ffmpeg installed and in your PATH?`
        )
      );
    });
  });
}
