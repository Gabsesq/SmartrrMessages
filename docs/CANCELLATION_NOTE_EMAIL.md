# Cancellation note email (Smartrr webhook)

When a **Subscription cancel** webhook includes a **non-empty free-text note**, the app emails **info@petreleaf.com** with the note, customer email, phone, and preset cancel reason (category).

## Smartrr setup

1. Smartrr → **Configuration** → **Integrations** → **Add Webhook**
2. Event: **Subscription cancel**
3. URL: `https://smartrr-messages.vercel.app/api/webhook` (your production URL)

## Vercel environment variables

```env
ENABLE_CANCELLATION_NOTE_EMAIL=1

# Resend — https://resend.com (verify sending domain for production)
RESEND_API_KEY=re_...

# Optional overrides
CANCELLATION_NOTE_EMAIL_TO=info@petreleaf.com
CANCELLATION_NOTE_EMAIL_FROM=Pet Releaf <noreply@your-verified-domain.com>
CANCELLATION_NOTE_MIN_LENGTH=1
```

Until `CANCELLATION_NOTE_EMAIL_FROM` uses a domain verified in Resend, use Resend’s test sender only for development.

## Webhook handler change

In `api/webhook.js`, after you parse `body` and before returning `200`:

```js
const { maybeSendCancellationNoteEmail } = require("../lib/cancellationEmail");

let cancellationNoteEmail = { skipped: true, reason: "not_attempted" };
try {
  cancellationNoteEmail = await maybeSendCancellationNoteEmail(body);
} catch (e) {
  cancellationNoteEmail = { skipped: true, reason: "email_error" };
  console.error("[webhook] cancellation note email error", e && e.message);
}
```

Include `cancellationNoteEmail` in the JSON response (alongside `failedPaymentCall`, `stored`, etc.).

## Behavior

| Condition | Result |
|-----------|--------|
| Not a cancel `eventType` | `skipped: not_cancel_event` |
| `ENABLE_CANCELLATION_NOTE_EMAIL` not `1` | `skipped: feature_flag_disabled` |
| No free-text note (or shorter than min length) | `skipped: no_free_text_note` |
| Note present | Email sent via Resend |

Preset **category** reason and **free-text** are read from several possible JSON paths (Smartrr field names may vary). After your first real payload, confirm fields in `/api/logs` and ask Smartrr for the canonical property names if needed.

## Alternative: Microsoft 365 / Outlook

This implementation uses **Resend** for a small, reliable server-to-inbox path. To send from `info@petreleaf.com` via Microsoft Graph instead, you need an Azure app and `Mail.ReadWrite` — say if you want that swapped in later.