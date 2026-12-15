export function requestLogPath(url?: string): string | undefined {
  return url?.split("?", 1)[0].replace(/^(\/(?:api\/)?pdf\/dl\/).*/i, "$1[REDACTED]");
}
