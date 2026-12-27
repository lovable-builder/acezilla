# acezilla market scanner

A small Chrome extension (Manifest V3) with the acezilla dragon logo. It reads shops (Allegro, Ceneo, Amazon, AliExpress), the Meta, TikTok and Google ad libraries, Google Trends and forums for Poland and Germany. It does not run on a server: these sites block data-centre traffic, so it works from your real browser session.

1. Chrome › Extensions › Developer mode › **Load unpacked** › pick this folder.
2. In acezilla open Setup › Scanner, make a token, and paste it into the extension (click the dragon icon › Connection settings) with the address https://acezilla.pl.
3. Search in Market research. While Chrome is open the extension reads each page slowly; a purple **!** on its icon means a site waits for you (a consent box or a check).

What it does and does not do
- It reads only public search result pages, one at a time, with 20-45 s between searches and at most 40 searches a day.
- It stops for 30 minutes at the first captcha or block page.
- It never logs in, never writes to any site and never reads your accounts.
- It sends only: offer id, title, price, "sold" count, review count, sponsored flag, and the number of results.

Some sites' terms restrict automated collection. Use it at your own discretion and keep volumes low.
