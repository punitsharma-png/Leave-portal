// e2e suites use their own queue namespace, so a dev API running against the same Redis never
// picks up (or interferes with) test jobs. Loaded before the app module reads its config.
process.env.QUEUE_PREFIX = 'leave-e2e';
process.env.NODE_ENV = 'test';
// "Send as each person" for the seeded @acme.test accounts (the mail tests use a fake transport).
process.env.MAIL_SEND_AS_DOMAIN = 'acme.test';
// Push off for every suite (empty keys win over .env): a test must never reach a real phone. The
// push suite turns it on with a fake sender.
process.env.VAPID_PUBLIC_KEY = '';
process.env.VAPID_PRIVATE_KEY = '';
