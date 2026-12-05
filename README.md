# GridLeague

A daily Sudoku league for Pi Network pioneers. Entry idea for the Pi Next hackathon.
Designed and built by **Pejman**, with AI assistance from Claude (Anthropic).

**[Try the interactive demo](https://pejmanlove5.github.io/gridleague/GridLeague.html)**: open it on your phone, no install needed. In the demo, Pi sign-in, payments and league players are simulated, and your progress stays in your browser.

![GridLeague screens](docs/screenshots/overview-1.png)
![GridLeague screens](docs/screenshots/overview-2.png)

## What it does

- One fresh Mini 6x6 and one Classic 9x9 puzzle every day, plus practice boards (4x4, 6x6, 9x9)
- Streaks with up to 3 shields, and 2 free hints per day
- Weekly leagues of up to 30 players (Bronze, Silver, Gold, Sapphire, Diamond) with promotion and relegation
- 7 languages (Persian, English, Arabic, Spanish, Indonesian, Turkish, Vietnamese), right-to-left layouts included
- Invites, optional reminder through Pi notifications, themes, privacy and terms pages, account deletion
- Sign-in and payments use Pi only. Purchases are convenience and cosmetics (in Pi: streak shield 0.2, 5 hints 0.1, themes 0.3, supporter badge 0.5). Nothing you buy adds points.

## How it stays fair

- Puzzles are generated on the server from a secret seed, so they cannot be looked up in advance.
- The server checks every answer and measures the solving time itself.
- Payments follow Pi's approve and complete steps and are verified on the server.

## Run it on your computer

Needs Node.js 22.13 or newer. Nothing else to install.

macOS / Linux:

    mkdir -p data
    MOCK_PI=1 node --disable-warning=ExperimentalWarning server/index.js

Windows (PowerShell):

    mkdir data
    $env:MOCK_PI=1; node --disable-warning=ExperimentalWarning server/index.js

Then open http://localhost:8080. `MOCK_PI=1` swaps Pi for a simulator: sign-in and payment dialogs are fake and nothing talks to Pi Network. The server refuses to start with `MOCK_PI=1` and `NODE_ENV=production`.

Tests (71):

    node --disable-warning=ExperimentalWarning --test "test/*.test.js"

## Status

- Works end to end with the built-in Pi simulator and passes its automated tests.
- Not connected to Pi Network yet. Real mode needs an app in the Pi Developer Portal (API key, https domain, validation key). See `.env.example`.
- Pi payments have only been tested against the simulator so far.

## Project layout

- `server/`: Node.js server and SQLite database
- `public/`: the web app (plain JavaScript, no framework)
- `shared/`: puzzle generator and scoring, used by both sides
- `test/`: automated tests
- `scripts/` and `docs/`: demo data, screenshot tools and screenshots
- `GridLeague.html`: the single-file interactive demo

<div dir="rtl">

## فارسی

GridLeague یک لیگ روزانهٔ سودوکو برای پایونیرهاست (ایدهٔ ورودی هکاتون Pi Next).
طراحی و ساخت: **پژمان** (با کمک هوش مصنوعی Claude).

**[نسخهٔ نمایشی تعاملی](https://pejmanlove5.github.io/gridleague/GridLeague.html)**: روی گوشی باز کن، نصب نمی‌خواهد. در این نسخه ورود Pi، پرداخت و بازیکنان لیگ شبیه‌سازی‌اند و پیشرفتت فقط در همان مرورگر می‌ماند.

اجرای آزمایشی روی کامپیوتر: Node.js نسخهٔ ۲۲٫۱۳ یا بالاتر، دستورهای بخش «Run it on your computer» (برای ویندوز نسخهٔ PowerShell)، بعد باز کردن http://localhost:8080

هنوز به Pi واقعی وصل نشده است و پرداخت‌ها فقط با شبیه‌ساز آزمایش شده‌اند.

</div>
