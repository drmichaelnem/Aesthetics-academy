const fetch = require('node-fetch');

// A Cloud API number must be registered before it can send (error 133010 otherwise).
// Registers it at startup, only if it is not connected yet: Meta allows just a few
// attempts per 72 hours. Never logs the PIN or the token.
const BASE = 'https://graph.facebook.com/v21.0';

async function ensureRegistered() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const pin = (process.env.WHATSAPP_PIN || '').trim();
  if (!token || !phoneId) return;

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const statusResponse = await fetch(`${BASE}/${phoneId}?fields=status`, { headers });
  const statusBody = await statusResponse.json();
  console.log(`WA-REGISTER status: http=${statusResponse.status} ${statusBody.status || '-'}`);
  if (!statusResponse.ok || statusBody.status === 'CONNECTED') return;

  if (!/^\d{6}$/.test(pin)) {
    console.log('WA-REGISTER skipped: WHATSAPP_PIN is missing or is not exactly 6 digits');
    return;
  }

  const response = await fetch(`${BASE}/${phoneId}/register`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ messaging_product: 'whatsapp', pin }),
  });
  const body = await response.json();
  const error = body.error ? `${body.error.code} ${body.error.message}` : '-';
  console.log(`WA-REGISTER result: http=${response.status} success=${body.success === true} error=${error}`);
}

module.exports = { ensureRegistered };
