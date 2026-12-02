const { normalizePhone } = require("./phoneNormalize");

const CANCEL_EVENT_RE = /CANCEL/i;

function trim(s) {
  return s == null ? "" : String(s).trim();
}

function isCancelEvent(body) {
  const eventType = body && (body.eventType || body.event_type || "");
  return CANCEL_EVENT_RE.test(String(eventType || ""));
}

function dig(obj, ...paths) {
  for (const path of paths) {
    const parts = path.split(".");
    let cur = obj;
    let ok = true;
    for (const p of parts) {
      if (cur == null || typeof cur !== "object") {
        ok = false;
        break;
      }
      cur = cur[p];
    }
    if (ok && cur != null && cur !== "") return cur;
  }
  return null;
}

/** Free-text note from Smartrr cancel webhook (not the preset category label). */
function getCustomerFreeTextNote(body) {
  const direct = [
    body?.cancellationNote,
    body?.customerNote,
    body?.customer_note,
    body?.cancellation_note,
    body?.freeTextNote,
    body?.free_text_note,
    body?.customNote,
    body?.custom_note,
    dig(body, "cancellation.customerNote"),
    dig(body, "cancellation.freeTextNote"),
    dig(body, "subscription.cancellationNote"),
    dig(body, "subscription.customerNote"),
    dig(body, "subscription.cancellation.customerNote"),
  ];
  for (const v of direct) {
    const t = trim(v);
    if (t) return t;
  }
  const prompt = dig(body, "cancellation.customerPromptResponse");
  if (trim(prompt)) return trim(prompt);
  return "";
}

/** Preset / category reason (button), not free text. */
function getCancellationCategoryReason(body) {
  const candidates = [
    body?.cancellationReason,
    body?.cancellation_reason,
    body?.reason,
    body?.reasonLabel,
    body?.reason_label,
    dig(body, "cancellation.reason"),
    dig(body, "cancellation.reasonText"),
    dig(body, "cancellation.reason.text"),
    dig(body, "cancellation.reasonText.en-US"),
    dig(body, "subscription.cancellationReason"),
  ];
  for (const v of candidates) {
    if (v == null) continue;
    if (typeof v === "object" && v !== null) {
      const label = v["en-US"] ?? v.label ?? v.name ?? v.text;
      const t = trim(label);
      if (t) return t;
      try {
        const t2 = trim(JSON.stringify(v));
        if (t2 && t2.length < 200) return t2;
      } catch {
        /* ignore */
      }
      continue;
    }
    const t = trim(v);
    if (t) return t;
  }
  const reasonId = body?.cancellationReasonId ?? dig(body, "cancellation.reasonId");
  if (reasonId != null && trim(reasonId)) return `Reason id: ${reasonId}`;
  return "";
}

function getCustomerEmail(body) {
  return trim(
    body?.customer?.email ??
      body?.customer_email ??
      dig(body, "customer.email") ??
      dig(body, "subscription.customer.email")
  );
}

function getCustomerPhone(body) {
  const raw = [
    body?.customer?.phone,
    body?.subscription?.shippingAddress?.phone,
    body?.customer?.defaultAddress?.phone,
    dig(body, "customer.phone"),
    dig(body, "customer.defaultAddress.phone"),
    dig(body, "subscription.shippingAddress.phone"),
  ].find(Boolean);
  return normalizePhone(raw) || trim(raw) || "";
}

function getSubscriptionId(body) {
  const sid = body?.subscription?.id ?? body?.subscription?.shopifyId;
  return sid != null && sid !== "" ? String(sid) : "";
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCancellationEmailHtml(fields) {
  const { note, email, phone, categoryReason, subscriptionId, eventType } = fields;
  return `<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<h2 style="font-size:16px;margin:0 0 12px">Subscription cancellation — customer left a note</h2>
<table cellpadding="6" style="border-collapse:collapse;font-size:14px">
<tr><td><strong>Customer email</strong></td><td>${escapeHtml(email || "—")}</td></tr>
<tr><td><strong>Phone</strong></td><td>${escapeHtml(phone || "—")}</td></tr>
<tr><td><strong>Cancel reason (category)</strong></td><td>${escapeHtml(categoryReason || "—")}</td></tr>
<tr><td><strong>Subscription</strong></td><td>${escapeHtml(subscriptionId || "—")}</td></tr>
<tr><td><strong>Event</strong></td><td>${escapeHtml(eventType || "—")}</td></tr>
</table>
<p style="margin:16px 0 6px"><strong>Customer&apos;s free-text note</strong></p>
<pre style="white-space:pre-wrap;background:#f5f5f5;padding:12px;border-radius:6px;font-size:13px">${escapeHtml(note)}</pre>
<p style="font-size:12px;color:#666">Sent by SmartrrMessage — cancellation webhook</p>
</body></html>`;
}

function isCancellationEmailEnabled() {
  return process.env.ENABLE_CANCELLATION_NOTE_EMAIL === "1";
}

function getMinNoteLength() {
  return Math.max(1, parseInt(process.env.CANCELLATION_NOTE_MIN_LENGTH || "1", 10) || 1);
}

/**
 * Send internal alert when cancel webhook includes a non-empty free-text note.
 * @returns {Promise<{ skipped: true, reason } | { sent: true }>}
 */
async function maybeSendCancellationNoteEmail(body) {
  if (!isCancelEvent(body)) return { skipped: true, reason: "not_cancel_event" };
  if (!isCancellationEmailEnabled()) {
    return { skipped: true, reason: "feature_flag_disabled" };
  }

  const note = getCustomerFreeTextNote(body);
  const categoryReason = getCancellationCategoryReason(body);
  const minLen = getMinNoteLength();
  if (!note || note.length < minLen) {
    return { skipped: true, reason: "no_free_text_note" };
  }
  if (categoryReason && note === categoryReason) {
    return { skipped: true, reason: "note_same_as_category_reason" };
  }

  const apiKey = trim(process.env.RESEND_API_KEY);
  if (!apiKey) return { skipped: true, reason: "missing_resend_api_key" };

  const to = trim(process.env.CANCELLATION_NOTE_EMAIL_TO) || "info@petreleaf.com";
  const from =
    trim(process.env.CANCELLATION_NOTE_EMAIL_FROM) ||
    "Smartrr Alerts <onboarding@resend.dev>";

  const email = getCustomerEmail(body);
  const phone = getCustomerPhone(body);
  const subscriptionId = getSubscriptionId(body);
  const eventType = String(body?.eventType || body?.event_type || "");

  const subjectParts = ["Subscription cancel note"];
  if (email) subjectParts.push(email);
  const subject = subjectParts.join(" — ").slice(0, 200);

  const html = buildCancellationEmailHtml({
    note,
    email,
    phone,
    categoryReason,
    subscriptionId,
    eventType,
  });

  const text = [
    "Subscription cancellation — customer left a note",
    "",
    `Customer email: ${email || "—"}`,
    `Phone: ${phone || "—"}`,
    `Cancel reason (category): ${categoryReason || "—"}`,
    `Subscription: ${subscriptionId || "—"}`,
    "",
    "Customer free-text note:",
    note,
  ].join("\n");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html,
      text,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`resend_${res.status}: ${data.message || res.statusText}`);
    err.status = res.status;
    throw err;
  }

  return { sent: true, id: data.id };
}

module.exports = {
  isCancelEvent,
  getCustomerFreeTextNote,
  getCancellationCategoryReason,
  maybeSendCancellationNoteEmail,
};