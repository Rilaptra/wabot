import { ApiHandler } from "../../../lib/types";
import { JsonResponse } from "../../../lib/api-utils";
import sharp from "sharp";
import { generateLog } from "../../../lib/utils";

// Tipe data untuk format output yang didukung oleh sharp
type SupportedFormat = keyof sharp.FormatEnum;

interface ImageInput {
  name: string;
  data: string; // Base64 encoded image data
}

export const POST: ApiHandler = async (req, res, context) => {
  // 1. Validasi Body Request untuk Batch
  const { images, toFormat } = req.body as {
    images?: ImageInput[];
    toFormat?: SupportedFormat;
  };

  if (!images || !Array.isArray(images) || images.length === 0 || !toFormat) {
    return JsonResponse(res, 400, {
      success: false,
      message:
        "Bad Request. Please provide 'images' (as an array of {name, data}) and 'toFormat'.",
    });
  }

  const supportedFormats: SupportedFormat[] = ["jpeg", "png", "webp"];
  if (!supportedFormats.includes(toFormat)) {
    return JsonResponse(res, 400, {
      success: false,
      message: `Unsupported format '${toFormat}'. Supported formats are: ${supportedFormats.join(
        ", "
      )}`,
    });
  }

  try {
    const conversionPromises = images.map(async (image) => {
      try {
        const inputBuffer = Buffer.from(image.data, "base64");

        generateLog(
          { type: "info", system: "ImageConvertAPI" },
          `Converting ${image.name} to ${toFormat}...`
        );

        const outputBuffer = await sharp(inputBuffer)
          .toFormat(toFormat, { quality: 90 })
          .toBuffer();

        const originalName = image.name.substring(
          0,
          image.name.lastIndexOf(".")
        );
        const newName = `${originalName}.${toFormat}`;

        return {
          success: true,
          name: newName,
          data: outputBuffer.toString("base64"),
          mimeType: `image/${toFormat}`,
        };
      } catch (err: any) {
        generateLog(
          { type: "error", system: "ImageConvertAPI" },
          `Failed to convert ${image.name}: ${err.message}`
        );
        return {
          success: false,
          name: image.name,
          error: err.message,
        };
      }
    });

    const results = await Promise.all(conversionPromises);

    generateLog(
      { type: "success", system: "ImageConvertAPI" },
      `Batch conversion completed. Processed ${images.length} images.`
    );

    return JsonResponse(res, 200, {
      success: true,
      message: `Processed ${images.length} images.`,
      data: {
        convertedImages: results,
      },
    });
  } catch (error: any) {
    generateLog(
      { type: "error", system: "ImageConvertAPI" },
      "An error occurred during batch conversion:",
      error.message
    );
    return JsonResponse(res, 500, {
      success: false,
      message: "An internal error occurred during batch processing.",
      error: error.message,
    });
  }
};
