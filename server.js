require('dotenv').config();
const express = require('express');

const instagramWebhook = require('./webhooks/instagram');
const whatsappWebhook = require('./webhooks/whatsapp');
const { startInstagramTokenRefresher } = require('./lib/instagramTokenRefresher');
const { startNudger } = require('./lib/nudger');
const { diagnoseWhatsapp, ensureTemplate } = require('./lib/whatsappDiagnose');
const { ensureRegistered } = require('./lib/whatsappRegister');
const { whatsappHealth } = require('./lib/whatsappHealth');

const app = express();
app.use(express.json());

app.get('/', (req, res) => {
  res.send('Aesthetics Academy message bot is running.');
});

app.use(express.static('public'));

app.use('/webhook/instagram', instagramWebhook);
app.use('/webhook/whatsapp', whatsappWebhook);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
  startInstagramTokenRefresher();
  startNudger();
  diagnoseWhatsapp()
    .then(ensureTemplate)
    .catch((err) => console.error('WA-DIAG failed:', err.message));
  whatsappHealth().catch((err) => console.error('WA-HEALTH failed:', err.message));
  ensureRegistered().catch((err) => console.error('WA-REGISTER failed:', err.message));
});
