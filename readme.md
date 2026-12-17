# RP Shop Cart Recovery

Emails shoppers who start checkout but don't pay, with a link that brings back their order. Part of the RP Shop family; needs RP Shop 0.10.0 or later.

## How it works
- When a shopper has typed a valid email and picked a product at checkout, the checkout is saved.
- After a quiet period (Settings: 15 minutes by default) it counts as abandoned, and the reminder emails go out at the times set on the Emails tab (by default after 1 hour, 1 day and 3 days).
- Each email has a link that opens the checkout with the products and details filled in, and can carry a one-use coupon for that shopper.
- Reminders stop as soon as the order is paid, or when the shopper unsubscribes (link in every email). A shopper who paid in the last 24 hours gets no new reminders.
- On first activation, the email templates from CartFlows Cart Abandonment Recovery are imported; without them three default reminders are added.

## What it stores
- Table `carts`: email, first and last name, country, products, total, status and reminder progress of each unfinished checkout. Deleted 30 days after the checkout started.
- Table `templates`: the reminder emails.
- Table `unsubscribes`: a one-way hash (SHA-256) of each address that unsubscribed, so it is never saved again.
- Table `sent_log`: which reminder went to which cart, and any coupon made for it. Deleted after about 30 days.
- Table `coupons`: one-use reminder coupons (code, the cart they belong to, discount, expiry, whether used). RP Shop asks this plugin about a code it doesn't know. Unused ones are deleted when they expire, all of them after 30 days.
- Options: `rpshop_cart_recovery_enabled`, `rpshop_cart_recovery_cutoff`, `rpshop_cart_recovery_imported`, `rpshop_cart_recovery_sign` (private signing key for unsubscribe links).
- Scheduled tasks: `rpshop_cart_recovery_tick` (hourly, plus short wake-ups while checkouts are open), `rpshop_cart_recovery_send` (one per email).

All of it can be removed in Tools › Database after the plugin is deleted. Old CartFlows tables are only read, never changed.

## Licence
MIT.
