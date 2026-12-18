2048 Telegram Mini App — Stage 2 backend foundation

What is included


index.html: current game frontend, with fake/demo ad rewards disabled.

backend/server.js: Express API with Telegram Mini App initData signature validation.

backend/schema.sql: PostgreSQL tables for player profiles, booster inventory, and game results.

GET /health: health check.

GET /api/me: authenticated profile read.

GET /api/leaderboard?period=all|month|week|day: TOP 100 query.

POST /api/game/result: idempotent result record.


Important limits — not production-ready yet


The current frontend still stores its game state in localStorage; it is NOT yet synchronized with this API.

/api/game/result accepts a client-reported score. Before launch, add replay/event validation or another anti-cheat method. Do not award coins, chests, or paid items from this endpoint yet.

Telegram Stars payments, Adsgram server-side reward verification, chest/ticket/booster economy mutations, and account migration are not implemented yet.

Do not put the Telegram bot token in frontend JavaScript or commit .env.


Setup


Install Node.js 20 or newer and PostgreSQL.

Create a PostgreSQL database.

Run backend/schema.sql against that database.

Copy .env.example to .env and set BOT_TOKEN and DATABASE_URL.

Run npm install, then npm start.

Check GET /health.


Authenticated API requests must send the Telegram Web App initData string in the X-Telegram-Init-Data header. In the frontend this is available as Telegram.WebApp.initData (not initDataUnsafe).


Next development stage


Connect frontend login and profile loading to /api/me.

Migrate wallet, tickets, booster stocks/levels and chest state to server-side transactions.

Add verified ad callbacks and Telegram Stars invoice/payment validation.

Add score anti-cheat before publishing global ranking.

