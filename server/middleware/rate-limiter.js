/**
 * IN-MEMORY RATE LIMITER
 * ======================
 * Token-bucket style rate limiting per IP address & route path.
 * Uses unref() cleanup timer so Node scripts/tests exit cleanly.
 */

const buckets = new Map();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (now - bucket.lastRequest > 600000) {
      buckets.delete(key);
    }
  }
}, 300000);

if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

export function resetRateLimits() {
  buckets.clear();
}

/**
 * Create a rate limiter middleware.
 * @param {Object} options
 * @param {number} options.windowMs - Time window in milliseconds (default: 60000 = 1 min)
 * @param {number} options.maxRequests - Max requests per window (default: 60)
 * @param {string} [options.message] - Custom error message
 * @param {string} [options.scopeName] - Optional explicit bucket scope name
 * @returns {Function} Express middleware
 */
export function rateLimit({ windowMs = 60000, maxRequests = 60, message = null, scopeName = null } = {}) {
  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
    const routeScope = scopeName || req.originalUrl?.split('?')[0] || req.path || '/';
    const key = `${ip}:${routeScope}`;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || now - bucket.windowStart > windowMs) {
      bucket = { count: 0, windowStart: now, lastRequest: now };
      buckets.set(key, bucket);
    }

    bucket.count++;
    bucket.lastRequest = now;

    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - bucket.count));

    if (bucket.count > maxRequests) {
      return res.status(429).json({
        success: false,
        error: message || 'Terlalu banyak permintaan. Silakan coba lagi nanti.',
        retryAfter: Math.ceil((bucket.windowStart + windowMs - now) / 1000)
      });
    }

    next();
  };
}

/**
 * Strict rate limiter for login endpoint.
 * 15 attempts per 15 minutes per IP.
 */
export const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  scopeName: 'auth_login',
  message: 'Terlalu banyak percobaan login. Silakan tunggu beberapa menit sebelum mencoba lagi.'
});

/**
 * General API rate limiter.
 * 240 requests per minute per IP.
 */
export const apiRateLimit = rateLimit({
  windowMs: 60000,
  maxRequests: 240,
  scopeName: 'api_global'
});
