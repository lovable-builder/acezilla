# acezilla Allegro scanner

A small Chrome extension (Manifest V3). It does not run on a server: Allegro blocks data-centre traffic, and it only works from a real browser session.

1. Chrome › Extensions › Developer mode › **Load unpacked** › pick this folder.
2. In acezilla open Connections › Allegro market scanner, make a token, paste it into this extension's options with the acezilla address.
3. Press **Scan Allegro now** in acezilla. While Chrome is open the extension reads the first search results page for each niche keyword.

What it does and does not do
- It reads only public search result pages, one at a time, with 20-45 s between searches and at most 40 searches a day.
- It stops for 30 minutes at the first captcha or block page.
- It never logs in, never writes to Allegro and never reads your Allegro account.
- It sends only: offer id, title, price, "sold" count, review count, sponsored flag, and the number of results.

Allegro's terms restrict automated collection. Use it at your own discretion and keep volumes low.
