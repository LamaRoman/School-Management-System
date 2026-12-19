import { z } from "zod";

// The original PATCH endpoint treats the submitted value as JavaScript truthiness.
export const toggleAnnouncementSchema = z.preprocess(
  body => ({ isActive: typeof body === "object" && body !== null && "isActive" in body ? body.isActive : undefined }),
  z.object({ isActive: z.coerce.boolean() }),
);

export type ToggleAnnouncement = z.infer<typeof toggleAnnouncementSchema>;
