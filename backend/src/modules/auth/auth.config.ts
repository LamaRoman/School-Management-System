export const ACCESS_TOKEN_EXPIRY = "15m";
export const ACCESS_COOKIE_MS = 15 * 60 * 1000;
export const REFRESH_TOKEN_MS = parseInt(process.env.REFRESH_TOKEN_DAYS || "30", 10) * 24 * 60 * 60 * 1000;

// A client whose refresh succeeded but lost the response can retry briefly with the rotated token.
export const REFRESH_GRACE_MS = 30_000;
export const REFRESH_CLEANUP_MS = 5 * 60 * 1000;
