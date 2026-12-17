# RP Shop Cart Recovery

Emails shoppers who start checkout but don't pay, with a link that brings back their order. It replaces CartFlows Cart Abandonment Recovery and imports its email templates. Part of the RP Shop family; needs RP Shop 0.10.0 or later. Runs sandboxed.

![Checkout with the reminder note under the email field](screenshot.webp)

## How it works
- When a shopper has typed a valid email and picked a product at checkout, the checkout is saved. While cart recovery is turned on (Settings tab), shoppers see a short note under the email field saying they may get a reminder.
- After a quiet period (15 minutes by default) it counts as abandoned, and the reminder emails go out at the times set on the Emails tab (by default after 1 hour, 1 day and 3 days).
- Each email has a link that opens the checkout with the products and details filled in, and can carry a one-use coupon for that shopper.
- Reminders stop as soon as the order is paid, or when the shopper unsubscribes (link in every email). A shopper who paid in the last 24 hours gets no new reminders.
- On first activation, the email templates from CartFlows Cart Abandonment Recovery are imported; without them three default reminders are added.

## Setup
1. Install and activate RP Shop, then RP Shop Cart Recovery.
2. Go to **Shop › Cart recovery**.
3. **Settings** tab: turn cart recovery on and choose after how many minutes a checkout counts as abandoned (5 to 240).
4. **Emails** tab: edit the reminders (subject, message, send after, on or off, optional coupon: percent or fixed amount, valid 1 to 30 days, optional free shipping) and send yourself a test.
5. **Carts** tab: saved checkouts by status (Active, Abandoned, Recovered: paid after a reminder, Paid (no reminder), Lost), with each cart's email, name, products, total, reminders sent and last update.

The Cart recovery screen is for users who can manage the shop. Test emails go to your own account address, at most 10 an hour.

The site must be able to send email (for example through an email sending plugin or the server's mail settings).

## What it stores
- Table `carts`: email (and a hash of it), first and last name, country, products, total, currency, typed coupon code, any reminder coupon made for it, checkout session ID and page, status, reminder progress, a hash of the restore link, and the order ID and amount once paid. Deleted 30 days after the checkout started.
- Table `templates`: the reminder emails.
- Table `unsubscribes`: an unsalted SHA-256 hash of each address that unsubscribed, so it is never saved again (anyone who knows an address can check it against the list). Kept with no time limit.
- Table `sent_log`: which reminder went to which cart, and any coupon made for it. Deleted after about 30 days.
- Table `coupons`: one-use reminder coupons (code, the cart and email hash they belong to, discount, expiry, whether used and on which order). RP Shop asks this plugin about a code it doesn't know. Unused ones are deleted when they expire, all of them after 30 days.
- Options: `rpshop_cart_recovery_enabled`, `rpshop_cart_recovery_cutoff`, `rpshop_cart_recovery_imported`, `rpshop_cart_recovery_sign` (private signing key for restore and unsubscribe links; keep it private).
- Scheduled tasks: `rpshop_cart_recovery_tick` (hourly, plus short wake-ups while checkouts are open), `rpshop_cart_recovery_send` (one per email).

Deletion runs while the plugin is active. Old CartFlows tables are only read, never changed.

## Permissions
- Read content (`content:read`): paid orders (checkout session, billing email, total, payment date), to stop reminders and count recoveries.
- Existing database tables it names (`tables`): reads the old CartFlows template tables for the first import.
- Send email (`mail`): the reminders.

## FAQ

**Is this allowed under privacy rules?** It saves an email only after the shopper typed it at checkout, tells them under the email field, deletes the data after 30 days (the hashes of unsubscribed addresses are kept, so they stay blocked) and honours unsubscribes. Check your own privacy policy mentions reminder emails.

**Do I need CartFlows installed?** No. Its templates are imported once if its tables are still in the database.

**Will a shopper get a reminder after paying?** No. Reminders stop when the order is paid, and anyone who paid in the last 24 hours gets none.

## Licence
MIT. See LICENSE. The icon (icon.svg) is based on Lucide's mail icon (ISC licence); its notice is in LICENSE.
