# RP Shop Cart Recovery: a RustPress plugin for abandoned cart emails

[![Downloads](https://img.shields.io/github/downloads/mzrikaz/rpshop-cart-recovery/total)](https://github.com/mzrikaz/rpshop-cart-recovery/releases)
[![Release](https://img.shields.io/github/v/release/mzrikaz/rpshop-cart-recovery)](https://github.com/mzrikaz/rpshop-cart-recovery/releases/latest)

RP Shop Cart Recovery is a [RustPress](https://rustpress.witsberry.com) plugin that emails shoppers who start checkout in an [RP Shop](https://github.com/mzrikaz/rp-shop) store but don't pay, with a link that brings back their order. It replaces CartFlows Cart Abandonment Recovery and imports its email templates.

It runs sandboxed.

![RP Shop checkout page](screenshot.webp)

## How it works

- When a shopper has typed a valid email and picked a product at checkout, the checkout is saved. While cart recovery is turned on, shoppers see a short note under the email field saying they may get a reminder.
- After a quiet period (15 minutes by default) it counts as abandoned, and the reminder emails go out at the times you set (by default after 1 hour, 1 day and 3 days).
- Each email has a link that opens the checkout with the products and details filled in, and can carry a one-use coupon for that shopper.
- Reminders stop as soon as the order is paid, or when the shopper unsubscribes (link in every email). A shopper who paid in the last 24 hours gets no new reminders.
- On first activation, the email templates from CartFlows Cart Abandonment Recovery are imported; without them three default reminders are added.

## Requirements

- RustPress 0.1.36 or later.
- RP Shop 0.10.0 or later (installed and active).
- The site must be able to send email (for example through an email sending plugin or the server's mail settings).

## Installation

1. Install and activate RP Shop first.
2. In your RustPress admin, open **Plugins › Add New**.
3. Find **RP Shop Cart Recovery**, click Install, then Activate.

## Settings

Go to **Shop › Cart recovery**.

- **Settings** tab: turn cart recovery on and choose after how many minutes a checkout counts as abandoned (5 to 240).
- **Emails** tab: edit the reminders (subject, message, send after, on or off, optional coupon: percent or fixed amount, valid 1 to 30 days, optional free shipping) and send yourself a test.
- **Carts** tab: saved checkouts by status (Active, Abandoned, Recovered: paid after a reminder, Paid (no reminder), Lost), with each cart's email, name, products, total, reminders sent and last update.

The Cart recovery screen is for users who can manage the shop. Test emails go to your own account address, at most 10 an hour.

## What it stores

- Table `carts`: email (and a hash of it), first and last name, country, products, total, currency, typed coupon code, any reminder coupon made for it, checkout session ID and page, status, reminder progress, a hash of the restore link, and the order ID and amount once paid. Deleted 30 days after the checkout started.
- Table `templates`: the reminder emails.
- Table `unsubscribes`: an unsalted SHA-256 hash of each address that unsubscribed, so it is never saved again (anyone who knows an address can check it against the list). Kept with no time limit.
- Table `sent_log`: which reminder went to which cart, and any coupon made for it. Deleted after about 30 days.
- Table `coupons`: one-use reminder coupons (code, the cart and email hash they belong to, discount, expiry, whether used and on which order). RP Shop asks this plugin about a code it doesn't know. Unused ones are deleted when they expire, all of them after 30 days.
- Options: `rpshop_cart_recovery_enabled`, `rpshop_cart_recovery_cutoff`, `rpshop_cart_recovery_imported`, `rpshop_cart_recovery_sign` (private signing key for restore and unsubscribe links; keep it private).
- Scheduled task `rpshop_cart_recovery_tick` (hourly, plus short wake-ups while checkouts are open; removed when the plugin is deactivated). Background jobs `rpshop_cart_recovery_send` (one per email; they send nothing while the plugin is off).

Old data is deleted while the plugin is active. When you delete the plugin, RustPress offers to remove its tables and options; leftovers can be removed in **Tools › Database**. Old CartFlows tables are only read, never changed.

## Permissions

- Read content (`content:read`): paid orders (checkout session, billing email, total, payment date), to stop reminders and count recoveries.
- Existing database tables it names (`tables`): reads the old CartFlows template tables for the first import.
- Send email (`mail`): the reminders.

## FAQ

**Is this allowed under privacy rules?**
It saves an email only after the shopper typed it at checkout, tells them under the email field, deletes the data after 30 days (the hashes of unsubscribed addresses are kept, so they stay blocked) and honours unsubscribes. Check that your own privacy policy mentions reminder emails.

**Do I need CartFlows installed?**
No. Its templates are imported once if its tables are still in the database.

**Will a shopper get a reminder after paying?**
No. Reminders stop when the order is paid, and anyone who paid in the last 24 hours gets none.

**Can I send a discount in the reminder?**
Yes. Each reminder can carry a one-use coupon (percent or fixed amount, optional free shipping) made just for that shopper.

## Licence and credits

MIT. See LICENSE. Made by [Witsberry Ltd](https://witsberry.com).

The icon (icon.svg) is based on Lucide's mail icon (ISC licence); its notice is in LICENSE.
