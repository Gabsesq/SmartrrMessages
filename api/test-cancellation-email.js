/**
 * Dry-run: parse a JSON body like a Smartrr cancel webhook and send the alert email
 * only if a free-text note is present.
 *
 * POST /api/test-cancellation-email?secret=LOGS_SECRET
 * Body: raw Smartrr webhook JSON (or { "eventType": "...", ... })
 */

const { maybeSendCancellationNoteEmail } = require("../lib/cancellationEmail");

function getSecret(req) {
  const q = req.query || {};
  return (
    (typeof q.secret === "string" && q.secret) ||
    (process.env.LOGS_SECRET || "").trim()
  );
}

function parseBody(req) {
  if (req.body == null) return {};
  if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  if (Buffer.isBuffer(req.body) && req.body.length) {
    try {
      return JSON.parse(req.body.toString("utf8"));
    } catch {
      return {};
    }
  }
  if (typeof req.body === "string" && req.body) {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return {};
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "method_not_allowed" });
  }

  const expected = (process.env.LOGS_SECRET || "").trim();
  const provided = (typeof req.query?.secret === "string" ? req.query.secret : "").trim();
  if (!expected || provided !== expected) {
    return res.status(401).json({ ok: false, error: "unauthorized" });
  }

  const body = parseBody(req);
  try {
    const result = await maybeSendCancellationNoteEmail(body);
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    return res.status(400).json({
      ok: false,
      error: "email_failed",
      message: e && e.message ? String(e.message) : "unknown",
    });
  }
};