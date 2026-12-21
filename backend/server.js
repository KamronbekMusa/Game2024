import express from "express";
import cors from "cors";
import helmet from "helmet";
import pg from "pg";
import crypto from "node:crypto";

const { Pool } = pg;
const app = express();
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.json({ limit: "32kb" }));

const PORT = Number(process.env.PORT || 3000);
const BOT_TOKEN = process.env.BOT_TOKEN;
const DATABASE_URL = process.env.DATABASE_URL;
const WEBAPP_ORIGIN = process.env.WEBAPP_ORIGIN || "";

if (!BOT_TOKEN || !DATABASE_URL) {
  console.error("Missing BOT_TOKEN or DATABASE_URL. Copy .env.example to .env and configure them.");
  process.exit(1);
}
if (WEBAPP_ORIGIN) app.use(cors({ origin: WEBAPP_ORIGIN }));

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false }
});

function verifyTelegramInitData(initData) {
  if (typeof initData !== "string" || !initData || initData.length > 8192) {
    throw new Error("Missing Telegram initData");
  }
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) throw new Error("Missing Telegram signature");
  params.delete("hash");

  const pairs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const calculated = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const a = Buffer.from(calculated, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error("Invalid Telegram signature");
  }

  const authDate = Number(params.get("auth_date") || 0);
  const maxAgeSeconds = 60 * 60 * 24;
  if (!authDate || Math.abs(Date.now() / 1000 - authDate) > maxAgeSeconds) {
    throw new Error("Telegram initData expired");
  }

  const userRaw = params.get("user");
  if (!userRaw) throw new Error("Telegram user is missing");
  const user = JSON.parse(userRaw);
  if (!Number.isSafeInteger(user.id)) throw new Error("Invalid Telegram user");
  return user;
}

async function auth(req, res, next) {
  try {
    const user = verifyTelegramInitData(req.header("X-Telegram-Init-Data"));
    req.telegramUser = user;
    next();
  } catch (error) {
    res.status(401).json({ error: "unauthorized", message: error.message });
  }
}

async function ensurePlayer(user) {
  const displayName = [user.first_name, user.last_name].filter(Boolean).join(" ").slice(0, 100);
  await pool.query(
    `INSERT INTO players (telegram_id, username, display_name, photo_url)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO UPDATE SET
       username = EXCLUDED.username,
       display_name = EXCLUDED.display_name,
       photo_url = EXCLUDED.photo_url,
       updated_at = NOW()`,
    [String(user.id), user.username || null, displayName || "Player", user.photo_url || null]
  );
  await pool.query(
    `INSERT INTO player_boosters (telegram_id, booster_key)
     VALUES ($1, 'undo'), ($1, 'shuffle'), ($1, 'erase')
     ON CONFLICT (telegram_id, booster_key) DO NOTHING`,
    [String(user.id)]
  );
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "2048-mini-app-api" }));

app.use("/api", auth);

app.get("/api/me", async (req, res) => {
  try {
    await ensurePlayer(req.telegramUser);
    const { rows } = await pool.query(
      `SELECT p.telegram_id, p.username, p.display_name, p.photo_url,
              p.coins, p.tickets, p.ticket_next_at, p.best_score,
              p.games_played, p.max_tile,
              b.booster_key, b.stock, b.level, b.next_at
       FROM players p
       LEFT JOIN player_boosters b ON b.telegram_id = p.telegram_id
       WHERE p.telegram_id = $1`,
      [String(req.telegramUser.id)]
    );
    const first = rows[0];
    const boosters = {};
    for (const row of rows) if (row.booster_key) {
      boosters[row.booster_key] = {
        stock: row.stock, level: row.level,
        nextAt: row.next_at ? new Date(row.next_at).toISOString() : null
      };
    }
    res.json({
      player: {
        telegramId: first.telegram_id,
        username: first.username,
        displayName: first.display_name,
        photoUrl: first.photo_url,
        coins: first.coins,
        tickets: first.tickets,
        ticketNextAt: first.ticket_next_at,
        bestScore: first.best_score,
        gamesPlayed: first.games_played,
        maxTile: first.max_tile,
        boosters
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "server_error" });
  }
});

app.get("/api/leaderboard", async (req, res) => {
  const period = ["all", "month", "week", "day"].includes(req.query.period) ? req.query.period : "all";
  const periodFilter = {
    all: "",
    month: "AND r.created_at >= date_trunc('month', NOW())",
    week: "AND r.created_at >= date_trunc('week', NOW())",
    day: "AND r.created_at >= date_trunc('day', NOW())"
  }[period];
  try {
    const { rows } = await pool.query(
      `SELECT p.telegram_id, p.username, p.display_name, p.photo_url,
              SUM(r.score)::bigint AS score
       FROM game_results r
       JOIN players p ON p.telegram_id = r.telegram_id
       WHERE TRUE ${periodFilter}
       GROUP BY p.telegram_id, p.username, p.display_name, p.photo_url
       ORDER BY score DESC, p.display_name ASC
       LIMIT 100`
    );
    res.json({ period, entries: rows.map((r, i) => ({ rank: i + 1, ...r })) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "server_error" });
  }
});

// This endpoint records a result, but score validation/replay verification must be added
// before public launch. Never use this client-reported score to award coins or paid items.
app.post("/api/game/result", async (req, res) => {
  const score = Number(req.body?.score);
  const maxTile = Number(req.body?.maxTile);
  const idempotencyKey = String(req.body?.gameId || "");
  if (!Number.isSafeInteger(score) || score < 0 || score > 10_000_000 ||
      !Number.isSafeInteger(maxTile) || maxTile < 0 || maxTile > 10_000_000 ||
      !/^[A-Za-z0-9_-]{8,80}$/.test(idempotencyKey)) {
    return res.status(400).json({ error: "invalid_result" });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await ensurePlayer(req.telegramUser);
    const inserted = await client.query(
      `INSERT INTO game_results (telegram_id, game_id, score, max_tile)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (telegram_id, game_id) DO NOTHING
       RETURNING id`,
      [String(req.telegramUser.id), idempotencyKey, score, maxTile]
    );
    if (inserted.rowCount) {
      await client.query(
        `UPDATE players SET
           best_score = GREATEST(best_score, $2),
           games_played = games_played + 1,
           max_tile = GREATEST(max_tile, $3),
           updated_at = NOW()
         WHERE telegram_id = $1`,
        [String(req.telegramUser.id), score, maxTile]
      );
    }
    await client.query("COMMIT");
    res.json({ saved: inserted.rowCount === 1, duplicate: inserted.rowCount === 0 });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    res.status(500).json({ error: "server_error" });
  } finally {
    client.release();
  }
});

app.listen(PORT, () => console.log(`2048 API listening on port ${PORT}`));
