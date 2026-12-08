# Administrator operations alerts

The standalone dispatch server collects **committed** driver audit events and canonical booking intake records into a separate, durable alert outbox. No call to Brevo is made within a booking, trip transition, driver acceptance, or customer-arrival request. It does not mount on the public website/payment server or modify passenger screens.

## Rollout

1. Confirm the dispatch database's verified recovery point before enabling this additive schema on that database. Deploying with `DISPATCH_ADMIN_ALERTS_ENABLED` unset or false never starts the worker or creates its tables.
2. Confirm that Brevo has an approved Sender ID and U.S. transactional SMS toll-free registration. Confirm the admin recipient has opted into internal alerts. Set `DISPATCH_ADMIN_ALERTS_ENABLED=true`, `DISPATCH_ADMIN_ALERT_RECIPIENT` to the business owner's approved U.S. phone number, `DISPATCH_ADMIN_ALERT_SMS_SENDER` to the registered SMS sender, and use the existing authorized `BREVO_API_KEY`. Do not place secrets in Git or in chat.
3. For WhatsApp priority, register the sender and approved utility templates in Brevo. Set `DISPATCH_ADMIN_ALERT_WA_SENDER` (digits with country code) and `DISPATCH_ADMIN_ALERT_WA_TEMPLATES_JSON` (JSON object of event names to approved numeric template IDs). The template API does not take run-time text substitutions here: use event-specific static alerts pointing to the panel without passenger details. Events: `new_booking`, `driver_accepted`, `driver_rejected`, `on_my_way`, `arrived_at_pickup`, `trip_started`, `trip_completed`, `no_show`. Missing/unconfigured templates use SMS, as does an explicit WhatsApp provider rejection.
4. The first enabled cycle records the activation instant; there is **no replay of pre-activation history**. The setting is persisted across deploys. Do not reset the cutoff or delete sent entries to force retries. If disabling an already activated worker temporarily, it will pick up intervening events on re-enable; coordinate if the intention is to skip them.
5. Verify app health, and test event/dedupe/transport behavior with a dedicated local database and stubbed fetch. Do not insert bogus live trips, send paid trial alerts, or change backup data. Provider acceptance is not proof of delivery to the handset.

The outbox records accepted, explicit failures, and unknown outcomes. A network failure, actionable provider uncertainty, or interrupted claim does not automatically resend or switch channels; that prevents double sends. Failed/unknown items require investigation. The normal activation never changes booking email or customer-arrival SMS.

Brevo references: [WhatsApp template API](https://developers.brevo.com/reference/send-whatsapp-message), [transactional SMS](https://developers.brevo.com/docs/transactional-sms-endpoints), [approved U.S. sender and toll-free requirements](https://help.brevo.com/hc/en-us/articles/28255350696466-Register-a-Sender-ID-to-send-SMS-messages).
