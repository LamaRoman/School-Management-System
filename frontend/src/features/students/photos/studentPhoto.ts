const MAX_ORIGINAL_BYTES = 10 * 1024 * 1024;
const UPLOAD_LIMIT = 300 * 1024;
const MAX_EDGE = 800;
const INVALID_IMAGE = "Choose a valid JPG, JPEG, PNG or WebP photo.";

async function checkFormat(file: File) {
  if (file.size > MAX_ORIGINAL_BYTES) throw new Error("Choose a photo up to 10 MB.");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = (signature: number[], offset = 0) =>
    signature.every((byte, index) => header[index + offset] === byte);
  const valid = (/\.jpe?g$/i.test(file.name) && matches([0xff, 0xd8, 0xff])) ||
    (/\.png$/i.test(file.name) && matches([137, 80, 78, 71, 13, 10, 26, 10])) ||
    (/\.webp$/i.test(file.name) && matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8));
  if (!valid) throw new Error(INVALID_IMAGE);
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
}

function dataURL(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the optimized photo."));
    reader.readAsDataURL(blob);
  });
}

// Work from the original pixels on every attempt to avoid repeated lossy compression.
export async function optimizeStudentPhoto(file: File): Promise<string> {
  await checkFormat(file);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error(INVALID_IMAGE); });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot optimize photos.");
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    let type = "image/webp";
    for (let edge = Math.min(longest, MAX_EDGE); edge > 0; edge = Math.floor(edge * 0.85)) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * edge / longest));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * edge / longest));
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.9, 0.85, 0.8, 0.75]) {
        let blob = await encode(canvas, type, quality);
        // Browsers without a WebP encoder can silently return PNG instead.
        if (type === "image/webp" && blob?.type !== type) {
          type = "image/jpeg";
          context.globalCompositeOperation = "destination-over";
          context.fillStyle = "white";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.globalCompositeOperation = "source-over";
          blob = await encode(canvas, type, quality);
        }
        if (!blob || blob.type !== type || !blob.size) throw new Error("Unable to optimize this photo.");
        if (blob.size < UPLOAD_LIMIT) return dataURL(blob);
      }
      if (edge <= 320) break;
    }
    throw new Error("This photo could not be optimized. Try another photo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
