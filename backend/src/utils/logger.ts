import { env } from "../config/env";
import pino from "pino";

const logger = pino({
  level: env.LOG_LEVEL,
  ...(env.NODE_ENV === "development" && {
    transport: { target: "pino/file", options: { destination: 1 } },
    formatters: {
      level(label) {
        return { level: label };
      },
    },
  }),
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
    ],
    censor: "[REDACTED]",
  },
});

export default logger;
