// rateLimit.js — per-IP request limits.
//
// IMPORTANT CAMPUS CAVEAT: a college network usually puts every device behind ONE public IP (NAT).
// To us, the whole campus can look like a single "user". Limits here are therefore deliberately
// generous: strict enough to stop a script, loose enough that a class full of students typing
// codes doesn't lock everyone out.
//
// The memory store is fine for one server instance. With several instances, each would count
// separately; a shared store (Redis/Postgres) would be needed then.
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';

const { windowMs, uploadsPerWindow, failedCodesPerWindow } = config.rateLimit;
const minutes = Math.round(windowMs / 60000);

function tooMany(message) {
  return (req, res) => res.status(429).json({ error: message });
}

const common = {
  windowMs,
  standardHeaders: 'draft-8', // RateLimit header tells clients when they can retry
  legacyHeaders: false,
  // IPv6 users get a whole /64 block each, so the default key groups by /56 subnet.
  // That stops someone from rotating through their own IPv6 addresses to reset the count.
};

/** Uploads: stops someone filling the disk or using us as free hosting. */
export const uploadLimiter = rateLimit({
  ...common,
  limit: uploadsPerWindow,
  handler: tooMany(`Too many uploads from your network. Try again in ${minutes} minutes.`),
});

/**
 * Code redemption: the brute-force defence.
 * skipFailedRequests:false + skipSuccessfulRequests:true means only WRONG codes (4xx) count.
 * A student who types the right code is never slowed down; a script guessing codes gets
 * `failedCodesPerWindow` guesses per window, then 429s.
 */
export const redeemLimiter = rateLimit({
  ...common,
  limit: failedCodesPerWindow,
  skipSuccessfulRequests: true,
  handler: tooMany(`Too many wrong codes from your network. Try again in ${minutes} minutes.`),
});
