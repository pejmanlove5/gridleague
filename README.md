# GridLeague

A daily Sudoku league for Pi Network pioneers. Entry for the Pi Next hackathon.
Designed and built by **Pejman**, with AI assistance from Claude (Anthropic).

Daily 6x6 and 9x9 puzzles, streaks with shields, weekly leagues (Bronze to Diamond), hints, invites,
7 languages (fa, en, ar, es, id, tr, vi) and optional Pi payments for cosmetics. Pi sign-in only, Pi-only payments.

## Try it on your computer (Node 22.13 or newer, nothing to install)

    mkdir -p data
    MOCK_PI=1 node --disable-warning=ExperimentalWarning server/index.js
    # then open http://localhost:8080

`MOCK_PI=1` swaps Pi for a simulator: the sign-in and the payment dialog are fake and nothing talks to Pi Network.
The server refuses to start with MOCK_PI=1 and NODE_ENV=production.

    node --disable-warning=ExperimentalWarning --test "test/*.test.js"    # 71 automated tests

## Real Pi mode

Needs your own app in the Pi Developer Portal (API key, https domain, validation key). See `.env.example`.
`public/index.html` is the page, but it loads the files next to it (`js/`, `css/`, `assets/`) and `shared/`,
so it does not work as one single file on its own.

## فارسی

GridLeague یک لیگ روزانه‌ی سودوکو برای پایونیرهاست (برنامه‌ی هکاتون Pi Next).
طراحی و ساخت: پژمان (با کمک هوش مصنوعی Claude).

اجرای آزمایشی روی کامپیوتر: Node نسخه‌ی 22.13 یا بالاتر، دو دستور بالا (mkdir و MOCK_PI=1 ...)، بعد باز کردن http://localhost:8080
در این حالت ورود و پرداخت Pi شبیه‌سازی‌اند و بازیکن‌های لیگ ساختگی‌اند.
