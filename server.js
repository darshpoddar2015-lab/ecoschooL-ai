import dotenv from "dotenv";
dotenv.config();
import express from "express";
import cors from "cors";
import Groq from "groq-sdk";
import fs from "fs";
import Parser from "rss-parser";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { createPointsEngine } = require("./rewards/pointsEngine.cjs");

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

// ---- Points: decided here on the server, never by the phone (rules in rewards/pointsEngine.cjs) ----
const rewards = createPointsEngine({
  stateFile: "rewards.json",
  config: {
    // Website (laptop) users: points pause at this many photo points and a reward code waits in the app.
    // Set WEB_POINTS_LIMIT=50 on the server for a quick live demo.
    WEB_PHOTO_POINTS_LIMIT: Number(process.env.WEB_POINTS_LIMIT) || 1000,
    PLAY_STORE_URL: "https://play.google.com/store/apps/details?id=com.ecoschool.ai",
  },
});
// Render wipes rewards.json on every deploy/restart. When the server has no record for a student,
// it takes back the points saved on their phone (newest), or else their old scores.json entry.
// Once the server has a record, these are ignored. (A real database would make this unnecessary.)
let legacyScores = {};
try { legacyScores = JSON.parse(fs.readFileSync("scores.json", "utf8")); } catch {}
const restorePoints = (userId, phonePoints, phoneScanned) => {
  const old = legacyScores[userId] || {};
  const pts = Number(phonePoints) > 0 ? Number(phonePoints) : Number(old.points) || 0;
  const scanned = Number(phoneScanned) > 0 ? Number(phoneScanned) : Number(old.scanned) || 0;
  rewards.importStartingPoints(userId, pts, scanned);
};

const cleanPlatform = (p) => (p === "android" || p === "ios" ? p : "web");
const scoreScan = async (req, { inputType, ai, imageBuffer }) => {
  const { user, deviceId, platform, capturedInApp } = req.body;
  if (!user) return null;
  const userId = String(user).slice(0, 40);
  rewards.registerUser({ userId, deviceId });
  restorePoints(userId, req.body.seed, req.body.seedScanned);
  const scoring = await rewards.processScan({
    userId, deviceId, inputType, ai, imageBuffer,
    capturedInApp: capturedInApp === true, platform: cleanPlatform(platform),
  });
  return { scoring, balance: rewards.getBalance(userId) };
};

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

// Qwen occasionally slips Chinese/Japanese/Korean words into English answers — remove them
const stripCJK = (s) => s.replace(/[　-〿぀-ヿ㐀-鿿가-힯＀-￯]+/g, "").replace(/ {2,}/g, " ");

// Text classification
app.post("/api/classify-waste", async (req, res) => {
  const { item } = req.body;
  if (!item) return res.status(400).json({ error: "No item provided" });

  try {
    const completion = await groq.chat.completions.create({
      model: "qwen/qwen3.8-27b",
      messages: [
        {
          role: "user",
          content: `You are a waste classification expert for a school recycling app. Always write every word in English only — never use Chinese or any other language.

Classify this item: "${item}"

Respond ONLY with a valid JSON object, no other text, no markdown, no code blocks:
{"category":"Wet Waste","emoji":"🌿","points":15,"tip":"Compost it or throw in green bin"}

Category must be one of: Wet Waste, E-Waste, Recyclable Waste, Dry Waste, Hazardous Waste, Medical Waste, Non-Recyclable Waste`,
        },
      ],
      max_tokens: 200,
    });

    const text = stripCJK(completion.choices[0]?.message?.content ?? "");
    console.log("Groq response:", text);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON found");
    const data = JSON.parse(jsonMatch[0]);
    const scored = await scoreScan(req, { inputType: "text", ai: { item, category: data.category, tip: data.tip } });
    res.json(scored ? { ...data, points: scored.scoring.awarded, scoring: scored.scoring, balance: scored.balance } : data);
  } catch (err) {
    console.error("Error:", err.message);
    res.status(500).json({ error: "Classification failed" });
  }
});

// Image classification
app.post("/api/classify-image", async (req, res) => {
  const { imageBase64 } = req.body;
  if (!imageBase64) return res.status(400).json({ error: "No image provided" });

  try {
    const completion = await groq.chat.completions.create({
      model: "qwen/qwen3.8-27b",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: imageBase64 },
            },
            {
              type: "text",
              text: `You are a waste classification expert for a school recycling app. Always write every word in English only — never use Chinese or any other language.

Look at this image and identify the waste item, then classify it.

Respond ONLY with a valid JSON object, no other text, no markdown, no code blocks:
{"item":"banana peel","category":"Wet Waste","emoji":"🌿","points":15,"tip":"Compost it or throw in green bin","isRealPhoto":true,"isScreenOrPrint":false}

Set "isScreenOrPrint" to true (and "isRealPhoto" to false) if the item is shown on a phone, laptop or TV screen, or is a printed photo, poster or drawing instead of a real object in front of the camera.

Category must be one of: Wet Waste, E-Waste, Recyclable Waste, Dry Waste, Hazardous Waste, Medical Waste, Non-Recyclable Waste`,
            },
          ],
        },
      ],
      max_tokens: 200,
    });

    const text = stripCJK(completion.choices[0]?.message?.content ?? "");
    console.log("Image response:", text);
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON found");
    const data = JSON.parse(jsonMatch[0]);
    const imageBuffer = Buffer.from(String(imageBase64).replace(/^data:[^,]*,/, ""), "base64");
    const scored = await scoreScan(req, {
      inputType: "photo", imageBuffer,
      ai: { item: data.item, category: data.category, tip: data.tip, isRealPhoto: data.isRealPhoto, isScreenOrPrint: data.isScreenOrPrint },
    });
    res.json(scored ? { ...data, points: scored.scoring.awarded, scoring: scored.scoring, balance: scored.balance } : data);
  } catch (err) {
    console.error("Error:", err.message);
    res.status(500).json({ error: "Image classification failed" });
  }
});
// Scores (server-side leaderboard)
const SCORES_FILE = "scores.json";
const readScores = () => { try { return JSON.parse(fs.readFileSync(SCORES_FILE, "utf8")); } catch { return {}; } };
const writeScores = (data) => fs.writeFileSync(SCORES_FILE, JSON.stringify(data));

app.get("/api/scores", (_req, res) => {
  const board = {};
  for (const [u, sc] of Object.entries(legacyScores)) board[u] = { points: Number(sc.points) || 0, scanned: Number(sc.scanned) || 0, updated: sc.updated || 0 };
  res.json({ ...board, ...rewards.leaderboard() });
});
// Old app versions (before the update) send their points here: used only to restore a student
// the server has no record of, so they still show on the leaderboard until they update
app.post("/api/scores", (req, res) => {
  const { user, points, scanned } = req.body || {};
  if (user) {
    const userId = String(user).slice(0, 40);
    rewards.registerUser({ userId });
    restorePoints(userId, points, scanned);
  }
  res.json({ ok: true });
});
app.delete("/api/scores", (req, res) => {
  const { keep } = req.query;
  if (!keep || !readAdmins().includes(keep)) return res.status(403).json({ error: "Admins only" });
  rewards.resetPoints(keep);
  const scores = readScores();
  writeScores(scores[keep] ? { [keep]: scores[keep] } : {});
  legacyScores = scores[keep] ? { [keep]: scores[keep] } : {};
  res.json({ ok: true });
});

// A student's points, badges and website → app reward
app.get("/api/points/:user", (req, res) => {
  const userId = String(req.params.user).slice(0, 40);
  rewards.registerUser({ userId });
  restorePoints(userId, req.query.seed, req.query.scanned);
  res.json({ ...rewards.getBalance(userId), appReward: rewards.getAppReward(userId, cleanPlatform(req.query.platform)) });
});
// Admin /setpoints
app.post("/api/points/admin-set", (req, res) => {
  const { admin, target, points } = req.body;
  if (!admin || !readAdmins().includes(admin)) return res.status(403).json({ error: "Admins only" });
  if (!target || isNaN(Number(points))) return res.status(400).json({ error: "target and points required" });
  res.json(rewards.adminSetPoints(String(target), Number(points), admin));
});
// Claim the website reward — only works from the phone app
app.post("/api/reward/claim", async (req, res) => {
  try {
    res.json(await rewards.claimAppReward(String(req.body.user || ""), { platform: cleanPlatform(req.body.platform), code: req.body.code }));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// News feed (cached 1 hour)
const rssParser = new Parser({
  timeout: 12000,
  headers: { "User-Agent": "Mozilla/5.0 (compatible; EcoSchoolBot/1.0)" },
  customFields: { item: ["media:thumbnail", "enclosure"] },
});
let newsCache = null; let newsCacheTime = 0;
app.get("/api/news", async (_req, res) => {
  if (newsCache && newsCache.length > 0 && Date.now() - newsCacheTime < 3600000) return res.json(newsCache);
  const feeds = [
    { url: "https://news.mongabay.com/feed/", label: "Mongabay" },
    { url: "https://www.theguardian.com/environment/rss", label: "The Guardian" },
    { url: "https://grist.org/feed/", label: "Grist" },
  ];
  const items = [];
  for (const { url, label } of feeds) {
    try {
      const feed = await rssParser.parseURL(url);
      const src = feed.title || label;
      feed.items.slice(0, 4).forEach((it) => {
        if (!it.title) return;
        items.push({
          title: it.title.trim(),
          link: it.link || it.guid || "",
          source: src,
          date: it.pubDate || it.isoDate || "",
          summary: (it.contentSnippet || it.summary || "").replace(/<[^>]*>/g,"").slice(0, 140),
        });
      });
    } catch (e) { console.log(`News feed failed (${label}):`, e.message); }
  }
  items.sort((a, b) => new Date(b.date) - new Date(a.date));
  const result = items.slice(0, 15);
  if (result.length > 0) { newsCache = result; newsCacheTime = Date.now(); }
  res.json(result);
});

// Chat (server-side, shared across all devices)
const CHAT_FILE = "chat.json";
const BANNED_FILE = "banned.json";
const readChat = () => { try { return JSON.parse(fs.readFileSync(CHAT_FILE, "utf8")); } catch { return []; } };
const writeChat = (msgs) => fs.writeFileSync(CHAT_FILE, JSON.stringify(msgs.slice(-300)));
const readBanned = () => { try { return JSON.parse(fs.readFileSync(BANNED_FILE, "utf8")); } catch { return []; } };
const writeBanned = (list) => fs.writeFileSync(BANNED_FILE, JSON.stringify(list));

app.get("/api/chat", (_req, res) => res.json(readChat()));
app.post("/api/chat", (req, res) => {
  const banned = readBanned();
  if (banned.includes(req.body.user)) return res.status(403).json({ error: "banned" });
  const msgs = readChat();
  msgs.push(req.body);
  writeChat(msgs);
  res.json({ ok: true });
});
app.delete("/api/chat", (_req, res) => { writeChat([]); res.json({ ok: true }); });
app.delete("/api/chat/user/:name", (req, res) => { writeChat(readChat().filter((m) => m.user !== req.params.name)); res.json({ ok: true }); });

// Admin list
const ADMINS_FILE = "admins.json";
const readAdmins = () => { try { return JSON.parse(fs.readFileSync(ADMINS_FILE, "utf8")); } catch { return ["beluga", "devansh"]; } };
const writeAdmins = (list) => fs.writeFileSync(ADMINS_FILE, JSON.stringify(list));

app.get("/api/admins", (_req, res) => res.json(readAdmins()));
app.post("/api/admins/:name", (req, res) => {
  const list = readAdmins();
  if (!list.includes(req.params.name)) list.push(req.params.name);
  writeAdmins(list);
  res.json({ ok: true });
});
app.delete("/api/admins/:name", (req, res) => {
  writeAdmins(readAdmins().filter((n) => n !== req.params.name));
  res.json({ ok: true });
});

// Ban list (server-enforced)
app.get("/api/banned", (_req, res) => res.json(readBanned()));
app.post("/api/banned/:name", (req, res) => {
  const list = readBanned();
  if (!list.includes(req.params.name)) list.push(req.params.name);
  writeBanned(list);
  res.json({ ok: true });
});
app.delete("/api/banned/:name", (req, res) => {
  writeBanned(readBanned().filter((n) => n !== req.params.name));
  res.json({ ok: true });
});

// Find recycling companies
app.post("/api/find-recyclers", async (req, res) => {
  const { item } = req.body;
  if (!item) return res.status(400).json({ error: "No item provided" });
  try {
    const completion = await groq.chat.completions.create({
      model: "qwen/qwen3.8-27b",
      messages: [{
        role: "user",
        content: `You are a recycling expert helping students in India find companies that recycle specific items. Always write every word in English only — never use Chinese or any other language.

For the item: "${item}"

List real companies, NGOs, or initiatives in India that accept, recycle, or upcycle this item.

Respond ONLY with a valid JSON object, no markdown:
{"item":"tyre","usages":["rubber mats","road construction","playground flooring"],"companies":[{"name":"Apollo Tyres Green Initiative","type":"Manufacturer take-back","note":"Contact your nearest dealer"},{"name":"Local tyre repair shops","type":"Informal recycling","note":"Many shops accept old tyres for reuse"}],"tip":"Never burn old tyres — it releases toxic chemicals."}`,
      }],
      max_tokens: 400,
    });
    const text = stripCJK(completion.choices[0]?.message?.content ?? "");
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON found");
    res.json(JSON.parse(jsonMatch[0]));
  } catch (err) {
    console.error("Recycler error:", err.message);
    res.status(500).json({ error: "Search failed" });
  }
});

// Flower classification
app.post("/api/classify-flower", async (req, res) => {
  const { item } = req.body;
  if (!item) return res.status(400).json({ error: "No item provided" });
  try {
    const completion = await groq.chat.completions.create({
      model: "qwen/qwen3.8-27b",
      messages: [{
        role: "user",
        content: `You are an expert in flower recycling and upcycling for a school project in India. Always write every word in English only — never use Chinese or any other language.

Classify this flower or plant item: "${item}"

Flowers collected from temples and homes can be recycled into:
- Agarbatti: marigold, rose petals, jasmine, tuberose, lotus — used to make incense sticks
- Gulal/Colors: rose, marigold, hibiscus, tesu — used for natural Holi colors and dyes
- Fertilizer/Compost: any wilted, mixed, or decayed flowers — used as organic compost
- Perfume/Attar: jasmine, mogra, rose, kewda, champa — used for essential oils and perfume
- Not Usable: plastic/artificial flowers, synthetic materials, non-flower items

Respond ONLY with a valid JSON object, no other text, no markdown, no code blocks:
{"flower":"marigold","product":"Agarbatti","emoji":"🪔","points":20,"tip":"Marigold flowers are perfect for making agarbatti incense sticks!"}

Product must be one of: Agarbatti, Gulal/Colors, Fertilizer/Compost, Perfume/Attar, Not Usable`,
      }],
      max_tokens: 200,
    });
    const text = stripCJK(completion.choices[0]?.message?.content ?? "");
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON found");
    res.json(JSON.parse(jsonMatch[0]));
  } catch (err) {
    console.error("Flower error:", err.message);
    res.status(500).json({ error: "Classification failed" });
  }
});

app.post("/api/classify-flower-image", async (req, res) => {
  const { imageBase64 } = req.body;
  if (!imageBase64) return res.status(400).json({ error: "No image provided" });
  try {
    const completion = await groq.chat.completions.create({
      model: "qwen/qwen3.8-27b",
      messages: [{
        role: "user",
        content: [
          { type: "image_url", image_url: { url: imageBase64 } },
          {
            type: "text",
            text: `You are an expert in flower recycling and upcycling for a school project in India. Always write every word in English only — never use Chinese or any other language.

Look at this image and identify the flower, then classify what it can be used for.

Flowers collected from temples and homes can be recycled into:
- Agarbatti: marigold, rose petals, jasmine, tuberose, lotus — incense sticks
- Gulal/Colors: rose, marigold, hibiscus, tesu — natural Holi colors
- Fertilizer/Compost: wilted or mixed flowers — organic compost
- Perfume/Attar: jasmine, mogra, rose, kewda — essential oils
- Not Usable: plastic/artificial flowers, non-flower items

Respond ONLY with a valid JSON object, no other text, no markdown, no code blocks:
{"flower":"marigold","product":"Agarbatti","emoji":"🪔","points":20,"tip":"Marigold flowers are perfect for making agarbatti!"}

Product must be one of: Agarbatti, Gulal/Colors, Fertilizer/Compost, Perfume/Attar, Not Usable`,
          },
        ],
      }],
      max_tokens: 200,
    });
    const text = stripCJK(completion.choices[0]?.message?.content ?? "");
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("No JSON found");
    res.json(JSON.parse(jsonMatch[0]));
  } catch (err) {
    console.error("Flower image error:", err.message);
    res.status(500).json({ error: "Image classification failed" });
  }
});

// Feedback email endpoint
app.post("/api/send-feedback", async (req, res) => {
  const { user, rating, category, text, time, to } = req.body;
  try {
    const nodemailer = await import("nodemailer");
    const transporter = nodemailer.default.createTransport({
      service: "gmail",
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
    });
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: to || "darshpoddar2015@gmail.com",
      subject: `EcoSchool Feedback from ${user} — ${"⭐".repeat(rating)} (${category})`,
      text: `From: ${user}\nRating: ${"⭐".repeat(rating)} (${rating}/5)\nCategory: ${category}\nDate: ${time}\n\n${text || "(no comment)"}`,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error("Email error:", err.message);
    res.json({ ok: false });
  }
});

import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = join(__dirname, "dist");

if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get(/(.*)/, (req, res) => {
    res.sendFile(join(distPath, "index.html"));
  });
}
app.get("/privacy", (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>Privacy Policy - EcoSchool AI</title></head><body style="font-family:Arial;max-width:800px;margin:40px auto;padding:20px">
<h1>Privacy Policy - EcoSchool AI</h1>
<p>Last updated: September 2026</p>
<p>EcoSchool AI ("the App") is developed by DP Studios. This privacy policy explains how we handle your data.</p>
<h2>Information We Collect</h2>
<p>The App may collect: device information, usage data, and content you submit (waste items, chat messages).</p>
<h2>How We Use Information</h2>
<p>We use collected information to provide waste classification, recycling information, and app features.</p>
<h2>Data Storage</h2>
<p>User data such as points and history are stored locally on your device. Chat messages are stored on our server.</p>
<h2>Third-Party Services</h2>
<p>We use Groq AI API for waste classification. Their privacy policy applies to data processed by their service.</p>
<h2>Children's Privacy</h2>
<p>EcoSchool AI is designed for students. We do not knowingly collect personal information from children under 13.</p>
<h2>Contact Us</h2>
<p>If you have questions about this privacy policy, contact us at: darshpoddar2015@gmail.com</p>
</body></html>`);
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`✅ Server running on port ${PORT}`));