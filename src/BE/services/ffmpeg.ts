/**
 * Converts a video buffer (MP4, WEBP, etc.) to a GIF buffer using ffmpeg via Bun.spawn.
 * @param inputBuffer The video data as a Buffer.
 * @returns A Promise that resolves with the GIF data as a Buffer.
 */
export async function convertToGif(inputBuffer: Buffer): Promise<Buffer> {
  const ffmpegArgs = [
    "ffmpeg",
    "-i",
    "pipe:0",
    "-vf",
    "fps=15,scale=320:-1:flags=lanczos",
    "-f",
    "gif",
    "pipe:1",
  ];

  let proc;
  try {
    proc = Bun.spawn(ffmpegArgs, {
      stdin: new Uint8Array(inputBuffer),
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch (err) {
    throw new Error(
      `Failed to spawn ffmpeg: ${
        err instanceof Error ? err.message : String(err)
      }. Is ffmpeg installed and in your PATH?`,
    );
  }

  const [stdoutBuf, stderrText, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    console.error("ffmpeg stderr:", stderrText);
    throw new Error(
      `ffmpeg process exited with code ${exitCode}: ${stderrText}`,
    );
  }

  return Buffer.from(stdoutBuf);
}
