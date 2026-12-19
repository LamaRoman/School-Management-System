import rateLimit from "express-rate-limit";

export function createRateLimiters() {
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { error: "Too many login attempts. Please try again in 15 minutes." },
    standardHeaders: true,
    legacyHeaders: false,
  });

  // change-password triggers bcrypt.compare (on currentPassword) and bcrypt.hash
  // (on newPassword) — both CPU-bound. Apply a strict limiter so an authenticated
  // attacker can't repeatedly call it to burn CPU.
  const passwordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { error: "Too many password change attempts. Please try again later." },
    standardHeaders: true,
    legacyHeaders: false,
  });

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 500,
    message: { error: "Too many requests. Please slow down." },
    standardHeaders: true,
    legacyHeaders: false,
    // Mounting publicLimiter on /public is not enough on its own: this one is
    // mounted on "/" and would still run afterwards, re-imposing the 500 cap it
    // is meant to be exempt from.
    skip: (req) => req.path.startsWith("/public/") || req.path === "/public",
  });

  // S6d — /public/* needs its own budget. The general limiter is 500 requests
  // per 15 minutes *per IP*, and a school's server-rendered website makes every
  // one of its visitors' requests arrive from a single server IP. Under quite
  // modest traffic the site would rate-limit itself, presenting as an
  // intermittently broken gallery that looks like a bug in the website.
  //
  // Still limited, just far higher, and these responses are cacheable
  // (see publicCache) so a well-behaved site should rarely come near it.
  const publicLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5_000,
    message: { error: "Too many requests. Please slow down." },
    standardHeaders: true,
    legacyHeaders: false,
  });

  return { loginLimiter, passwordLimiter, publicLimiter, apiLimiter };
}
