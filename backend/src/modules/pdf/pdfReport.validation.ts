import { z } from "zod";

export const reportQuerySchema = z.object({
  mode: z.preprocess(value => value === "bw" ? "bw" : "color", z.enum(["bw", "color"])),
  format: z.preprocess(value => value === "html", z.boolean()),
});
