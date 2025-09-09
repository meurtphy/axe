// Proxy OpenAI + front statique — Node 18+ (ESM)
import express from "express";
import morgan from "morgan";
import cors from "cors";
import rateLimit from "express-rate-limit";
import compression from "compression";
import path from "path";
import { fileURLToPath } from "url";

const {
  OPENAI_API_KEY,
  PORT = 3000,
  CORS_ORIGIN = "",
  SHARED_SECRET = "",                        // optionnel : protège /api si défini
  OPENAI_BASE_URL = "https://api.openai.com",
  OPENAI_ORGANIZATION = "",                  // optionnel
  OPENAI_PROJECT = "",                       // optionnel
  BODY_LIMIT = "2mb",
  RL_WINDOW_MS = "60000",
  RL_MAX = "60",
  TIMEOUT_MS = "60000",
  MODELS_ALLOW = "",                         // ex: "gpt-4o-mini,gpt-4o"
} = process.env;

if (!OPENAI_API_KEY) {
  console.error("❌ Manque OPENAI_API_KEY dans l'env");
  process.exit(1);
}

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ---------- Middlewares globaux ---------- */
app.use(compression());
app.use(morgan("tiny"));

const allowedOrigins = CORS_ORIGIN
  ? CORS_ORIGIN.split(",").map(s => s.trim()).filter(Boolean)
  : [];
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.length === 0) return cb(null, true);
    return allowedOrigins.includes(origin) ? cb(null, true) : cb(new Error("Origin not allowed by CORS"));
  },
}));
app.options("*", cors());

app.use(express.json({ limit: BODY_LIMIT }));
app.use(rateLimit({
  windowMs: Number(RL_WINDOW_MS),
  max: Number(RL_MAX),
  standardHeaders: true,
  legacyHeaders: false,
}));

/* ---------- Front statique (public, pas d'auth) ---------- */
app.use(express.static(path.join(__dirname, "public"), {
  index: "index.html",
  extensions: ["html"]
}));
app.get("/favicon.ico", (_req, res) => res.status(204).end());

/* ---------- Router API (protégé si SHARED_SECRET) ---------- */
const api = express.Router();

if (SHARED_SECRET) {
  api.use((req, res, next) => {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (token !== SHARED_SECRET) return res.status(401).json({ error: "Unauthorized" });
    next();
  });
}

/* ---------- Utilitaires ---------- */
app.get("/", (_req, res) => {
  res.type("text/plain").send("GPT proxy OK. Try GET /api/health or POST /api/chat");
});
app.get("/healthz", (_req, res) => res.json({ ok: true }));
api.get("/health", (_req, res) => res.json({ ok: true, uptime: process.uptime() }));
api.get("/chat", (_req, res) => res.status(405).json({ error: "Use POST on /api/chat" }));

function validateMessages(messages) {
  if (!Array.isArray(messages)) return "messages doit être un tableau";
  for (const m of messages) {
    if (!m || typeof m !== "object") return "chaque message doit être un objet {role, content}";
    if (!["system", "user", "assistant", "tool"].includes(m.role)) return `role invalide: ${m.role}`;
    if (typeof m.content !== "string") return "content doit être une chaîne";
  }
  return null;
}
function isModelAllowed(model) {
  if (!MODELS_ALLOW) return true;
  const set = new Set(MODELS_ALLOW.split(",").map(s => s.trim()).filter(Boolean));
  return set.has(model);
}

/* ---------- /api/chat : proxy OpenAI Chat Completions ---------- */
api.post("/chat", async (req, res) => {
  const startedAt = Date.now();
  try {
    const {
      messages = [],
      model = "gpt-4o-mini",
      temperature = 0.7,
      max_tokens,
      stream = true,
      ...rest
    } = req.body || {};

    const msgErr = validateMessages(messages);
    if (msgErr) return res.status(400).json({ error: msgErr });
    if (!isModelAllowed(model)) return res.status(400).json({ error: `Modèle non autorisé: ${model}` });

    // Abort & timeout
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Number(TIMEOUT_MS));
    req.on("close", () => controller.abort());

    // En-têtes OpenAI
    const headers = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${OPENAI_API_KEY}`,
    };
    if (OPENAI_ORGANIZATION) headers["OpenAI-Organization"] = OPENAI_ORGANIZATION;
    if (OPENAI_PROJECT) headers["OpenAI-Project"] = OPENAI_PROJECT;

    // Requête amont
    const upstream = await fetch(`${OPENAI_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages, temperature, max_tokens, stream: !!stream, ...rest }),
      signal: controller.signal,
    }).catch(err => ({ ok:false, status:502, text:()=>Promise.resolve(err.message) }));

    clearTimeout(timeout);

    if (!upstream.ok) {
      let detail = "";
      try { detail = await upstream.text(); } catch {}
      if (upstream.status === 401) console.warn("OpenAI 401: clé invalide/manquante (OPENAI_API_KEY).");
      try { return res.status(upstream.status).json(JSON.parse(detail)); }
      catch { return res.status(upstream.status).json({ error: "Upstream error", detail }); }
    }

    // Retour JSON complet si stream=false
    if (!stream) {
      const json = await upstream.json();
      return res.status(200).json(json);
    }

    // --- Streaming SSE (IMPORTANT: on écrit le chunk brut, sans ré-encoder) ---
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const reader = upstream.body.getReader();
    const keepAlive = setInterval(() => { try { res.write(`: keep-alive ${Date.now()}\n\n`); } catch {} }, 15000);

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) res.write(value);              // ✅ pas de TextEncoder ici
      }
    } finally {
      clearInterval(keepAlive);
      res.end();
      console.log(`stream completed in ${Date.now() - startedAt}ms`);
    }
  } catch (err) {
    const aborted = err?.name === "AbortError";
    if (!res.headersSent) {
      res.status(aborted ? 499 : 500).json({
        error: aborted ? "Client closed request or timeout" : "Proxy error",
        detail: err?.message
      });
    } else {
      try { res.end(); } catch {}
    }
  }
});

/* ---------- Montage du router API ---------- */
app.use("/api", api);

/* ---------- 404 ---------- */
app.use((_req, res) => res.status(404).json({ error: "Not found" }));

/* ---------- Start ---------- */
app.listen(PORT, () => {
  console.log(`🚀 Proxy OpenAI prêt sur http://0.0.0.0:${PORT}`);
});
