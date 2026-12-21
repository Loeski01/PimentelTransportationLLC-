'use strict';
// Only loaded by the loopback PostgreSQL integration fixture.
const fs = require('node:fs');
const path = process.env.TEST_BREVO_CAPTURE;
if (!path || process.env.BREVO_API_KEY !== 'offline-mail-fixture') throw Error('Unsafe mail fixture configuration');
globalThis.fetch = async (url, init) => {
  if (String(url) !== 'https://api.brevo.com/v3/smtp/email' || init.method !== 'POST')
    throw Error('Unexpected outbound request in the isolated integration test');
  const mail = JSON.parse(init.body);
  if (!mail.to?.every(recipient => recipient.email.endsWith('@example.invalid')))
    throw Error('Refusing non-fixture recipient');
  fs.appendFileSync(path, JSON.stringify(mail) + '\n');
  return new Response(JSON.stringify({messageId:'offline-acceptance-test'}), {status:201});
};
