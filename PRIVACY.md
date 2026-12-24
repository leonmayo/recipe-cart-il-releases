# מתכון לסל (Matkon LaSal): Privacy policy

Last updated: December 2026

[עברית](https://github.com/leonmayo/recipe-cart-il-releases/blob/main/PRIVACY.he.md)

**Short version:** what the extension stores stays in your browser. It talks to the supermarket sites you use, and sends us anonymous usage counts and error reports so we can tell what works and fix what breaks. Those never include your name, address, account, what you actually bought, or the pages you read. You can turn them off in the settings page.

## What the extension stores, and where

In your browser's extension storage (`chrome.storage.local`), on your computer only:

- **Your delivery address** (city and street, and the ids the address list gives them), if you enter one in the settings page. It's used to find the branch that delivers to you at each chain.
- **The branch found for each chain** for that address.
- **The recipe you're ordering**, for up to 30 minutes, between clicking "מילוי הסל" and the store site opening. It's deleted once used.
- **Whether a newer version exists** (its number and a short note).
- **Usage counts waiting to be sent** (see below), and a random install id.

In `chrome.storage.sync`: the ingredients you marked "תמיד יש לי בבית" (always at home). If you're signed in to Chrome with sync on, Chrome copies this list to your other computers through your Google account; otherwise it stays on this computer.

Nothing is stored anywhere else. Uninstalling the extension deletes all of it.

## What is sent, and to whom

- **Recipe pages:** the extension reads the recipe on the page you're viewing (its ingredient list) inside your browser. Nothing from those pages is sent anywhere except the ingredient names below. On YouTube, to find the ingredients, the extension may fetch the video's captions and a recipe page linked in the video's description, the same as opening that link.
- **Supermarket sites** (shufersal.co.il, rami-levy.co.il, carrefour.co.il, tivtaam.co.il, keshet-teamim.co.il): ingredient names are sent to their product search, the same as typing them in the site's search box. Your city and street are sent to Rami Levy's address lookup and delivery check, and your city is matched against the delivery areas the Self-Point stores (Carrefour, Tiv Taam, Keshet Teamim) publish. When you fill a cart, the chosen products are added through the store's own site, with your normal session on that site.
- **Our own server, only when you send a problem report ("ספרו לנו"):** you write what went wrong and press send. The report holds what you wrote (with e-mail addresses and phone numbers removed), the extension version, the random install id below, the chain, and, for a report from the comparison or the cart, the recipe's name and link and short lines on what the extension showed (for example which ingredients were missing). It's sent only when you press send, even if usage counts are off. We read reports on our server's summary page, and may copy them to a private issue list on GitHub that only the developers can see. They're kept for 120 days.
- **Our own server, for anonymous usage counts and error reports** (unless you turn them off in the settings page). See the next section.
- **No one else.** No ads, no third-party analytics or trackers, and no data is sold or shared.

## Anonymous usage counts and error reports

About every 10 minutes, if anything happened, the extension sends a small batch of events to a server we run on Cloudflare (a Cloudflare Worker with its own database). The events, and everything each one may carry:

| Event | What it carries |
| --- | --- |
| A recipe was found | the recipe site's domain (for example heninthekitchen.com) and the number of ingredients |
| A store comparison finished | how many ingredients, how many stores were checked, how many had everything, how many failed |
| A store tab was opened to fill a cart | which chain, how many ingredients, whether it was a two-store or meal order |
| The cart review was ready | which chain, how many lines, how many were ticked, how many need checking, how many are pantry or at-home items |
| Items were added to the cart | which chain, and counts: lines, ticked by us, added, kept as we picked, unticked, swapped, added by you, at home, not in the cart, out of stock. Also the text of ingredient lines we couldn't find any product for (for example "2 כפות טחינה גולמית"), unless you turn that off |
| Feedback | which chain, and thumbs up or down |
| An error in the extension | where it happened, which chain, and the error message, with links, e-mail addresses and long numbers removed |

Each batch also has the extension version and a random install id. The id isn't linked to you, your Google account or any store account, and it's replaced with a new one every 30 days. Times are rounded to the minute.

Never sent: your address or branch, your name, your store account or cart contents beyond the counts above, product names or prices, the address of the page you're on, or anything you type (except a report you choose to send). The server doesn't store IP addresses. Data is kept for 120 days, then deleted, and is used only to improve the extension and to report overall numbers (for example "300 weekly users").

**Turning it off:** in the settings page, under "עזרה בשיפור התוסף", untick the box to stop all usage counts and error reports (anything not yet sent is deleted). To stop only the unmatched ingredient lines, untick that box under "הגדרות נוספות" ("שורות מצרכים שלא מצאנו").

## The Android app

The Android app (מתכון לסל for phones) works like the extension. What it keeps (the delivery address, saved recipes and history, the "always at home" list, remembered choices, how each chain last answered) stays in the app's own storage on the phone, and uninstalling the app deletes it. It talks to the five supermarket sites as the extension does, and once a day it reads a small file in our public releases repo on GitHub to see whether a newer version is out.

Since version 0.7.17 the app also sends the same anonymous usage counts and error reports as the extension, listed in the table above, to the same server, at most every 10 minutes and only when something happened. For a found recipe it also sends how the recipe came in (a shared post, a pasted list, a saved recipe, or a link). Each batch carries the app's version and a random install id, replaced every 30 days. Since 0.7.17 a problem report ("ספרו לנו", in the comparison, the cart or the settings page) also goes to our server as it does from the extension, only when you write it and press send, even if usage counts are off. It holds what you wrote (with e-mail addresses and phone numbers removed), the app version and the random install id, and, for a report from the comparison or the cart, the recipe's name and link and short lines on what the app showed. Since that version the app also asks "how did the cart turn out?" (👍/👎) after filling the cart, and the answer goes with the usage counts.

**How to turn it off in the app:** open the settings page from the recipe screen and untick the box under "עזרה בשיפור האפליקציה". Anything not yet sent is deleted.

## Permissions and why

- **Read pages on all sites:** to spot recipes on whatever site you're reading. Only recipe ingredient lists are read.
- **Access to the five supermarket sites:** to search products, check stock at your branch, and add items to your cart.
- **Storage:** to keep the address, branches and "always at home" list above.
- **Alarms:** to run the twice-daily version check and send usage counts in small batches.
- **Scripting / active tab:** to show the recipe button on tabs that were open before installing, or when you click the toolbar icon.

## Contact

Questions: open an issue at [https://github.com/leonmayo/recipe-cart-il-releases/issues](https://github.com/leonmayo/recipe-cart-il-releases/issues), or contact the developer through the Chrome Web Store listing.
