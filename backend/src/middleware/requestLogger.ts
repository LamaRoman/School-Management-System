import pinoHttp from "pino-http";
import logger from "../utils/logger";
import { requestLogPath } from "../utils/requestLogPath";

const requestLogger = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) => (req as any).url === "/health",
  },
  customLogLevel(_req, res, err) {
    if (err || (res.statusCode && res.statusCode >= 500)) return "error";
    if (res.statusCode && res.statusCode >= 400) return "warn";
    return "info";
  },
  customSuccessMessage(req, res) {
    return `${res.statusCode} ${req.method} ${requestLogPath(req.url)}`;
  },
  customErrorMessage(req, res) {
    return `${res.statusCode} ${req.method} ${requestLogPath(req.url)}`;
  },
  serializers: {
    req(req) {
      return {
        method: req.method,
        url: requestLogPath(req.url),
        remoteAddress: req.remoteAddress,
      };
    },
    res(res) {
      return { statusCode: res.statusCode };
    },
  },
});

export default requestLogger;
