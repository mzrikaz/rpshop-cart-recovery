const rp = require('rustpress')();
const store = require('./lib/store.js');

// rp-shop contracts (0.10.0): capture from its quote route, restore links, payment stops reminders, email note.
require('./lib/capture.js').register(rp);
require('./lib/restore.js').register(rp);
require('./lib/paid.js').register(rp);
// Reminder coupons live in the own table; rp-shop asks for them (rpshop_coupon_lookup) and reports uses.
require('./lib/coupon.js').register(rp);
rp.addFilter('rpshop_checkout_email_note', async (note) => {
  if (String(((rp.context() || {}).fired_by) || '') !== 'rp-shop') return note;
  return (await store.settings(rp)).enabled ? "We may email you a reminder if you don't finish your order." : note;
}, 10, 1);

// Scheduler (hourly event + 5-minute queued wake-ups) and the per-email queue job.
rp.addAction('rpshop_cart_recovery_tick', () => require('./lib/tick.js').tick(rp), 10, 0);
require('./lib/send.js').register(rp);
require('./lib/unsubscribe.js').register(rp);
require('./lib/admin/page.js').register(rp);
require('./lib/status.js').register(rp);

rp.onActivate(async () => {
  await store.ensureAll(rp);
  await store.signKey(rp, true);
  await require('./lib/import.js').run(rp);
  // The core offers hourly, twicedaily, daily, weekly: hourly, plus queued wake-ups every 5 minutes while carts are open.
  if (!(await rp.nextScheduled('rpshop_cart_recovery_tick'))) {
    if (!(await rp.scheduleEvent(Date.now() / 1000 + 60, 'hourly', 'rpshop_cart_recovery_tick'))) await rp.log('hourly scheduler event could not be created', 'warning');
  }
});
// Queued wake-ups left behind do nothing while the plugin is off (its hooks don't run).
rp.onDeactivate(async () => {
  await rp.clearScheduledHook('rpshop_cart_recovery_tick');
});

rp.run();
