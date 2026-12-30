export const MAX_IMAGE_FILE_SIZE = 15 * 1024 * 1024;

export async function uploadImages(path: "/announcements" | "/gallery", body: FormData) {
  const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || ""}${path}`, {
    method: "POST",
    credentials: "include",
    body,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Upload failed");
  }
}
