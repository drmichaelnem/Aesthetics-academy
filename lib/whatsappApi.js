const fetch = require('node-fetch');

const GRAPH_API_BASE = 'https://graph.facebook.com/v21.0';

async function sendWhatsappMessage(to, text) {
  const accessToken = process.env.WA_ACCESS_TOKEN;
  const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
  const url = `${GRAPH_API_BASE}/${phoneNumberId}/messages`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: text },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`WhatsApp send failed: ${response.status} ${errorBody}`);
  }

  return response.json();
}

// Preferred template first (utility); while Meta has not approved it yet, fall back
// to the already-approved one, so alerts never stop. Switches back on its own.
// Meta holds messages of the newer template (held_for_quality_assessment), so the older, already
// proven one goes first.
const LEAD_TEMPLATES = ['new_lead_from_instagram', 'new_inquiry_instagram'];

async function sendLeadAlert(phoneNumber, topic, instagramName) {
  let lastError;
  for (const templateName of LEAD_TEMPLATES) {
    try {
      return await sendLeadAlertWith(templateName, phoneNumber, topic, instagramName);
    } catch (err) {
      lastError = err;
      if (!err.templateNotReady) throw err;
    }
  }
  throw lastError;
}

async function sendLeadAlertWith(templateName, phoneNumber, topic, instagramName) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const recipient = process.env.WHATSAPP_ALERT_RECIPIENT;
  const url = `${GRAPH_API_BASE}/${phoneNumberId}/messages`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: recipient,
      type: 'template',
      template: {
        name: templateName,
        language: { code: 'he' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', parameter_name: 'instagram_name', text: instagramName || 'לא זמין' },
              { type: 'text', parameter_name: 'phone_number', text: phoneNumber },
              { type: 'text', parameter_name: 'topic', text: topic },
            ],
          },
        ],
      },
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    const error = new Error(`WhatsApp lead alert failed (${templateName}): ${response.status} ${errorBody}`);
    // 132001: template missing/not approved in this language; 132015/132016: paused/disabled.
    error.templateNotReady = /"code":\s*(132001|132015|132016)\b/.test(errorBody);
    throw error;
  }

  const result = await response.json();
  const sentTo = String(recipient || '').slice(-4);
  const id = result.messages && result.messages[0] && result.messages[0].id;
  const state = result.messages && result.messages[0] && result.messages[0].message_status;
  console.log(`WhatsApp lead alert sent via ${templateName} to ...${sentTo} (id=${id ? id.slice(-12) : '-'} status=${state || '-'})`);
  return result;
}

module.exports = { sendWhatsappMessage, sendLeadAlert };
