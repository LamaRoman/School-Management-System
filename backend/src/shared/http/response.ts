import type { Response } from "express";

export function sendSuccess(res: Response, data: unknown, status = 200) {
  res.status(status).json({ data });
}
