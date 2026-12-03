/**
 * EcoSchool AI — Points Engine
 * ------------------------------------------------------------
 * Server-side points with anti-farming rules and Amazon Pay Gift Card redemption.
 *
 * Golden rule: the phone NEVER decides points. The app sends the scan,
 * this engine decides how many points (if any) it is worth.
 *
 * Layers of protection
 *   1. Typed scans = learning mode (0 points). Only in-app camera photos earn.
 *   2. AI authenticity check: photos of a screen / printout earn nothing.
 *   3. Duplicate-photo detection (perceptual hash) — same photo resent,
 *      resized or recompressed is caught, across ALL accounts.
 *   4. Cooldown between rewarded scans, daily scan limit, daily point cap.
 *   5. Same item within 24 h = 0; repeats of a category shrink (100%, 100%, 50%, 50%, 25%, 0).
 *   6. Smart-bin proof: a signed "item dropped" event from the bin doubles
 *      points and confirms them instantly.
 *   7. Points stay PENDING for 7 days before they can be redeemed.
 *   8. Risk score: suspicious behaviour puts the account under teacher review
 *      (pending points frozen, no redemptions).
 *   9. Redemption needs teacher-verified student + parent consent, has a
 *      minimum, a monthly ₹ cap and admin approval. Rewards go to the
 *      PARENT's Amazon Pay (phone number), not the child's.
 *
 * Storage: plain JSON (saved to a file if `stateFile` is given) so it runs
 * for a demo with zero setup. Swap for MongoDB/Firestore/Postgres later —
 * every read/write goes through `state`.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');

let sharp = null;
try { sharp = require('sharp'); } catch (_) { /* only needed for photo hashing */ }

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const DEFAULT_CONFIG = {
  // Points per category (same as the app's Waste Categories slide)
  POINTS: { wet: 15, ewaste: 20, recyclable: 10, dry: 8, hazardous: 25, medical: 25, nonrecyclable: 5 },

  // Earning rules
  REQUIRE_IN_APP_CAMERA: true,      // gallery uploads earn 0
  MIN_AI_CONFIDENCE: 0.7,           // AI must be this sure about the item
  COOLDOWN_SEC: 45,                 // gap between rewarded scans
  DAILY_MAX_REWARDED_SCANS: 10,
  DAILY_POINT_CAP: 150,
  SAME_ITEM_WINDOW_HRS: 24,
  CATEGORY_REPEAT_MULTIPLIERS: [1, 1, 0.5, 0.5, 0.25], // 6th+ scan of a category in a day = 0
  DUP_HASH_DISTANCE: 6,             // ≤ 6 of 64 bits different = same photo
  HASH_MEMORY_DAYS: 30,             // remember photo fingerprints this long
  HOLD_DAYS: 7,                     // pending → redeemable after this
  TZ_OFFSET_MIN: 330,               // IST, for "today" limits
  TIME_ZONE: 'Asia/Kolkata',        // for "today at 9:31 pm" in messages

  // Laptop (web) users: after this many points from laptop photos, laptop
  // earning pauses and they get a real reward code to claim in the phone app.
  WEB_PHOTO_POINTS_LIMIT: 1000,
  APP_PLATFORMS: ['android', 'ios'],
  APP_REWARD: { bonusPoints: 200, badge: 'Eco Champion', label: '200 bonus points + Eco Champion badge' },
  PLAY_STORE_URL: 'https://play.google.com/store/apps/details?id=YOUR.PACKAGE.NAME',

  // Smart bin
  BIN_BONUS_MULTIPLIER: 2,
  BIN_MATCH_WINDOW_SEC: 90,         // scan must be within 90 s of the drop
  BIN_CLOCK_SKEW_SEC: 120,
  BIN_DROPS_SKIP_HOLD: true,

  // Risk
  MAX_ACCOUNTS_PER_DEVICE: 2,
  RISK_REVIEW_THRESHOLD: 50,
  SUSPICIOUS_BLOCKS_PER_DAY: 15,

  // Redemption (₹)
  POINTS_PER_RUPEE: 20,             // 1,000 points = ₹50
  MIN_REDEEM_POINTS: 1000,
  MONTHLY_REDEEM_CAP_RUPEES: 100,
};

const CATEGORY_ALIASES = {
  wet: 'wet', 'wet waste': 'wet', organic: 'wet', biodegradable: 'wet',
  ewaste: 'ewaste', 'e-waste': 'ewaste', 'e waste': 'ewaste', electronic: 'ewaste',
  recyclable: 'recyclable', recycle: 'recyclable', 'recyclable waste': 'recyclable',
  nonrecyclable: 'nonrecyclable', 'non-recyclable': 'nonrecyclable', 'non-recyclable waste': 'nonrecyclable', 'non recyclable waste': 'nonrecyclable',
  dry: 'dry', 'dry waste': 'dry',
  hazardous: 'hazardous', 'hazardous waste': 'hazardous',
  medical: 'medical', 'medical waste': 'medical', biomedical: 'medical',
};

// Reasons that look like someone trying to game the system
const SUSPICIOUS_REASONS = new Set([
  'duplicate_photo', 'photo_used_by_another_account', 'too_fast',
  'same_item_recently', 'gallery_upload', 'photo_of_screen_or_printout',
]);

function emptyState() {
  return { users: {}, devices: {}, scans: [], photoHashes: [], binDrops: [], ledger: [], redemptions: [] };
}

function createPointsEngine(options = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(options.config || {}) };
  cfg.POINTS = { ...DEFAULT_CONFIG.POINTS, ...((options.config || {}).POINTS || {}) };
  cfg.APP_REWARD = { ...DEFAULT_CONFIG.APP_REWARD, ...((options.config || {}).APP_REWARD || {}) };
  const now = options.now || (() => Date.now());
  const binSecrets = options.binSecrets || {};          // { binId: 'long-random-secret' }
  const stateFile = options.stateFile || null;

  let state = emptyState();
  if (stateFile && fs.existsSync(stateFile)) state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));

  const save = () => {
    if (!stateFile) return;
    const tmp = stateFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, stateFile);
  };

  // One request at a time per student, so 10 parallel requests can't all
  // slip past the cooldown before the first one is recorded.
  const locks = new Map();
  function withUserLock(userId, fn) {
    const prev = locks.get(userId) || Promise.resolve();
    const run = prev.then(fn, fn);
    locks.set(userId, run.catch(() => {}));
    return run;
  }

  const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

  function startOfDay(t) {
    const off = cfg.TZ_OFFSET_MIN * MIN;
    return Math.floor((t + off) / DAY) * DAY - off;
  }
  function startOfMonth(t) {
    const d = new Date(t + cfg.TZ_OFFSET_MIN * MIN);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - cfg.TZ_OFFSET_MIN * MIN;
  }

  function getUser(userId) {
    const u = state.users[userId];
    if (!u) throw httpError(404, 'Unknown student. Register first.');
    return u;
  }

  // ---------- Accounts ----------

  function registerUser({ userId, schoolId, deviceId }) {
    if (!userId) throw httpError(400, 'userId required');
    let u = state.users[userId];
    if (!u) {
      u = state.users[userId] = {
        id: userId, schoolId: schoolId || null, createdAt: now(),
        verified: false, verifiedBy: null, parent: null,
        devices: [], risk: 0, riskLog: [], status: 'active', lastBlockFlagDay: null,
        badges: [], appReward: null,
      };
    }
    if (deviceId) linkDevice(u, deviceId);
    save();
    return publicUser(u);
  }

  function linkDevice(u, deviceId) {
    if (!deviceId || u.devices.includes(deviceId)) return;
    u.devices.push(deviceId);
    const owners = (state.devices[deviceId] = state.devices[deviceId] || []);
    if (!owners.includes(u.id)) owners.push(u.id);
    if (owners.length > cfg.MAX_ACCOUNTS_PER_DEVICE) {
      for (const id of owners) addRisk(state.users[id], 20, `many_accounts_on_one_device (${owners.length})`);
    }
  }

  function addRisk(u, amount, reason) {
    if (!u) return;
    u.risk += amount;
    u.riskLog.push({ at: now(), amount, reason });
    if (u.status === 'active' && u.risk >= cfg.RISK_REVIEW_THRESHOLD) u.status = 'review';
  }

  /** Teacher confirms this account is a real student of the school. */
  function verifyStudent(userId, teacherId) {
    const u = getUser(userId);
    u.verified = true; u.verifiedBy = teacherId; u.verifiedAt = now();
    save();
    return publicUser(u);
  }

  /**
   * Record the parent who will receive rewards. Call this only AFTER you have
   * verified the parent (e.g. OTP to their phone). Under India's DPDP law,
   * processing an under-18's data needs verifiable parental consent.
   */
  function recordParentConsent(userId, { name, phone, method }) {
    const u = getUser(userId);
    if (!/^\+91[6-9]\d{9}$/.test(phone || '')) throw httpError(400, 'Parent phone must look like +919876543210');
    if (!name || name.trim().length < 4) throw httpError(400, 'Parent name (min 4 characters) required');
    const others = Object.values(state.users).filter((o) => o.id !== userId && o.parent && o.parent.phone === phone);
    if (others.length >= 3) addRisk(u, 15, 'parent_phone_shared_by_many_accounts'); // siblings are fine, 4+ is odd
    u.parent = { name: name.trim(), phone, method: method || 'otp', consentAt: now() };
    save();
    return publicUser(u);
  }

  function clearReview(userId, adminId) {
    const u = getUser(userId);
    u.status = 'active'; u.risk = 0;
    u.riskLog.push({ at: now(), amount: 0, reason: `review cleared by ${adminId}` });
    save();
    return publicUser(u);
  }

  function banUser(userId, adminId) {
    const u = getUser(userId);
    u.status = 'banned';
    u.riskLog.push({ at: now(), amount: 0, reason: `banned by ${adminId}` });
    for (const e of state.ledger) if (e.userId === userId && e.status === 'pending') e.status = 'void';
    save();
    return publicUser(u);
  }

  const listFlagged = () => Object.values(state.users).filter((u) => u.status !== 'active').map(publicUser);

  // ---------- Smart bin ----------

  /**
   * The bin's laptop calls this when an item physically drops into the bin.
   * signature = HMAC_SHA256(binSecret, `${binId}|${ts}|${nonce}`) as hex.
   */
  function registerBinDrop({ binId, ts, nonce, signature }) {
    const secret = binSecrets[binId];
    if (!secret) throw httpError(403, 'Unknown bin');
    ts = Number(ts);
    if (!ts || !nonce || !signature) throw httpError(400, 'binId, ts, nonce, signature required');
    const expected = crypto.createHmac('sha256', secret).update(`${binId}|${ts}|${nonce}`).digest('hex');
    const a = Buffer.from(String(signature), 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw httpError(403, 'Bad bin signature');
    if (Math.abs(now() - ts) > cfg.BIN_CLOCK_SKEW_SEC * 1000) throw httpError(400, 'Bin clock out of sync');
    if (state.binDrops.some((d) => d.binId === binId && d.nonce === nonce)) throw httpError(409, 'Replayed drop');
    const drop = { id: newId('drop'), binId, at: ts, nonce, claimedBy: null };
    state.binDrops.push(drop);
    save();
    return { ok: true, dropId: drop.id };
  }

  function claimBinDrop(binId, userId, t) {
    const win = cfg.BIN_MATCH_WINDOW_SEC * 1000;
    const drop = state.binDrops
      .filter((d) => d.binId === binId && !d.claimedBy && Math.abs(t - d.at) <= win)
      .sort((x, y) => x.at - y.at)[0];
    if (drop) { drop.claimedBy = userId; drop.claimedAt = t; }
    return drop || null;
  }

  // ---------- Scans ----------

  /**
   * @param {object} p
   * @param {string} p.userId
   * @param {string} [p.deviceId]
   * @param {'photo'|'text'} p.inputType
   * @param {Buffer} [p.imageBuffer]       the photo, for duplicate detection
   * @param {boolean} [p.capturedInApp]    true if taken with the in-app camera
   * @param {object} p.ai                  from your Groq call:
   *        { category, item, confidence, isRealPhoto, isScreenOrPrint }
   * @param {string} [p.binId]             bin QR the student scanned before dropping
   */
  function processScan(p) {
    return withUserLock(p.userId, () => scanLocked(p));
  }

  async function scanLocked({ userId, deviceId, inputType, imageBuffer, capturedInApp, ai = {}, binId, platform = 'web' }) {
    const t = now();
    prune(t);
    const u = getUser(userId);
    if (deviceId) linkDevice(u, deviceId);

    const category = CATEGORY_ALIASES[String(ai.category || '').toLowerCase().trim()] || null;
    const itemKey = normalizeItem(ai.item);
    const scan = {
      id: newId('scan'), userId, at: t, inputType, category, itemKey, platform: onApp(platform) ? platform : 'web',
      item: ai.item ? String(ai.item).slice(0, 80) : null, tip: ai.tip ? String(ai.tip).slice(0, 200) : null,
      awarded: 0, reasons: [], binVerified: false,
    };
    const result = {
      scanId: scan.id, category, item: scan.item, awarded: 0, status: 'none', reasons: scan.reasons, binVerified: false, message: '',
      alreadyScanned: null,   // set when this scan was blocked because they scanned it before
      lastScanned: null,      // their most recent earlier scan of the same item, if any (info only)
      redirectTo: null,       // app should open this (history page, earlier scan highlighted)
      appReward: null,        // laptop users: reward card with a part-hidden code to claim in the app
    };
    const previous = itemKey ? lastScanOfItem(userId, itemKey) : null;
    if (previous) result.lastScanned = historyEntry(previous, t);

    const finish = () => {
      state.scans.push(scan);
      flagIfSpamming(u, t);
      save();
      return result;
    };
    const deny = (code, message) => { scan.reasons.push(code); result.message = message; return finish(); };
    const alreadyScanned = (code, earlier, what) => {
      const entry = historyEntry(earlier, t);
      result.alreadyScanned = entry;
      result.redirectTo = `/history?highlight=${encodeURIComponent(earlier.id)}`;
      const earned = earlier.awarded > 0 ? ` and earned ${earlier.awarded} points` : '';
      return deny(code, `You already scanned ${what} ${entry.when}${earned}. Opening it in your history.`);
    };

    if (u.status === 'banned') return deny('account_banned', 'This account is blocked.');
    if (!category) return deny('unknown_category', 'Could not tell which bin this goes in. Try a clearer photo.');
    if (inputType !== 'photo') {
      const seen = previous ? ` You scanned this before ${result.lastScanned.when}.` : '';
      return deny('learning_mode', `Typed scans are for learning. Snap a photo of the real item to earn points.${seen}`);
    }
    if (cfg.REQUIRE_IN_APP_CAMERA && !capturedInApp) return deny('gallery_upload', 'Use the in-app camera to earn points. Gallery photos don\'t count.');
    if (typeof ai.confidence === 'number' && ai.confidence < cfg.MIN_AI_CONFIDENCE) return deny('low_confidence', 'Not sure what this is. Try again with better light.');
    if (ai.isScreenOrPrint === true || ai.isRealPhoto === false) {
      addRisk(u, 5, 'photo_of_screen_or_printout');
      return deny('photo_of_screen_or_printout', 'Point the camera at a real item, not a screen or picture.');
    }

    const webEarned = scan.platform === 'web' ? webPhotoPoints(userId) : 0;
    if (scan.platform === 'web' && webEarned >= cfg.WEB_PHOTO_POINTS_LIMIT) {
      result.appReward = rewardCard(ensureAppReward(u, t), scan.platform);
      return deny('web_limit_reached', `You've earned ${cfg.WEB_PHOTO_POINTS_LIMIT.toLocaleString('en-IN')} points on your laptop! Keep scanning in the EcoSchool AI app, where your reward code is waiting.`);
    }

    const rewarded = state.scans.filter((s) => s.userId === userId && s.awarded > 0);
    const dayStart = startOfDay(t);
    const today = rewarded.filter((s) => s.at >= dayStart);
    const last = rewarded[rewarded.length - 1];

    if (last && t - last.at < cfg.COOLDOWN_SEC * 1000) {
      const wait = Math.ceil((cfg.COOLDOWN_SEC * 1000 - (t - last.at)) / 1000);
      return deny('too_fast', `Slow down! Next points in ${wait}s.`);
    }
    if (today.length >= cfg.DAILY_MAX_REWARDED_SCANS) return deny('daily_scan_limit', 'You\'ve hit today\'s scan limit. Come back tomorrow!');

    if (imageBuffer && sharp) {
      const hash = await hashImage(imageBuffer);
      const since = t - cfg.HASH_MEMORY_DAYS * DAY;
      const match = state.photoHashes.find((h) => h.at >= since && hamming(h.hash, hash) <= cfg.DUP_HASH_DISTANCE);
      if (!match) state.photoHashes.push({ hash, userId, at: t, scanId: scan.id });
      if (match && match.userId === userId) {
        const original = state.scans.find((s) => s.id === match.scanId);
        if (original) return alreadyScanned('duplicate_photo', original, 'this photo');
        return deny('duplicate_photo', 'You already scanned this photo.');
      }
      if (match) {
        // Never reveal another student's history — just block it
        addRisk(u, 15, 'photo_used_by_another_account');
        return deny('photo_used_by_another_account', 'This photo was already used by another account.');
      }
    } else if (!imageBuffer) {
      return deny('missing_image', 'Photo missing.');
    }

    const sameItem = itemKey && [...rewarded].reverse().find((s) => s.itemKey === itemKey && t - s.at < cfg.SAME_ITEM_WINDOW_HRS * HOUR);
    if (sameItem) return alreadyScanned('same_item_recently', sameItem, `${aOrAn(sameItem.item || itemKey)}`);

    const nth = today.filter((s) => s.category === category).length;
    const mult = cfg.CATEGORY_REPEAT_MULTIPLIERS[nth] ?? 0;
    if (mult === 0) return deny('category_limit', `Enough ${category} waste for today. Try sorting something else!`);

    let pts = Math.round(cfg.POINTS[category] * mult);
    if (mult < 1) scan.reasons.push(`repeat_category_x${mult}`);

    if (binId) {
      if (claimBinDrop(binId, userId, t)) {
        scan.binVerified = result.binVerified = true;
        pts = Math.round(pts * cfg.BIN_BONUS_MULTIPLIER);
      } else {
        scan.reasons.push('no_matching_bin_drop');
      }
    }

    const earnedToday = today.reduce((sum, s) => sum + s.awarded, 0);
    pts = Math.min(pts, cfg.DAILY_POINT_CAP - earnedToday);
    if (pts <= 0) return deny('daily_point_cap', 'Daily points maxed out. Great job today!');
    if (scan.platform === 'web') pts = Math.min(pts, cfg.WEB_PHOTO_POINTS_LIMIT - webEarned);
    const hitLaptopMilestone = scan.platform === 'web' && webEarned + pts >= cfg.WEB_PHOTO_POINTS_LIMIT;

    const confirmedNow = scan.binVerified && cfg.BIN_DROPS_SKIP_HOLD;
    scan.awarded = result.awarded = pts;
    result.status = confirmedNow ? 'confirmed' : 'pending';
    state.ledger.push({
      id: newId('led'), userId, type: 'scan', ref: scan.id, points: pts,
      status: result.status, at: t, availableAt: confirmedNow ? t : t + cfg.HOLD_DAYS * DAY,
    });
    result.message = confirmedNow
      ? `+${pts} points (bin-verified ✔)`
      : `+${pts} points, unlocking in ${cfg.HOLD_DAYS} days`;
    if (hitLaptopMilestone) {
      result.appReward = rewardCard(ensureAppReward(u, t), scan.platform);
      result.message += `. 🎉 You hit ${cfg.WEB_PHOTO_POINTS_LIMIT.toLocaleString('en-IN')} laptop points and unlocked a reward! Open the EcoSchool AI app to see your full code and claim it.`;
    }
    return finish();
  }

  function flagIfSpamming(u, t) {
    const dayStart = startOfDay(t);
    if (u.lastBlockFlagDay === dayStart) return;
    const blocked = state.scans.filter((s) => s.userId === u.id && s.at >= dayStart && s.reasons.some((r) => SUSPICIOUS_REASONS.has(r))).length;
    if (blocked >= cfg.SUSPICIOUS_BLOCKS_PER_DAY) {
      addRisk(u, 10, `${blocked}_blocked_attempts_in_one_day`);
      u.lastBlockFlagDay = dayStart;
    }
  }

  // ---------- Laptop → app reward ----------

  const onApp = (platform) => cfg.APP_PLATFORMS.includes(platform);

  function webPhotoPoints(userId) {
    return state.scans.reduce((sum, s) => (s.userId === userId && s.platform === 'web' ? sum + s.awarded : sum), 0);
  }

  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L mix-ups
  function newRewardCode() {
    let code;
    do {
      const bytes = crypto.randomBytes(8);
      const chars = [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
      code = `ECO-${chars.slice(0, 4)}-${chars.slice(4)}`;
    } while (Object.values(state.users).some((x) => x.appReward && x.appReward.code === code));
    return code;
  }

  function ensureAppReward(u, t) {
    if (!u.appReward) u.appReward = { code: newRewardCode(), unlockedAt: t, claimedAt: null, reward: { ...cfg.APP_REWARD } };
    return u.appReward;
  }

  /** On laptop the code is part-hidden: ECO-7K••-••Q2. In the app it's shown in full. */
  function rewardCard(r, platform) {
    const [, a, b] = r.code.split('-');
    const visible = onApp(platform);
    return {
      code: visible ? r.code : `ECO-${a.slice(0, 2)}••-••${b.slice(2)}`,
      fullCodeShown: visible,
      reward: r.reward.label,
      claimed: !!r.claimedAt,
      unlockedAt: new Date(r.unlockedAt).toISOString(),
      message: r.claimedAt
        ? 'Reward claimed. Keep scanning in the app!'
        : visible
          ? 'Here is your full code. Tap Claim to add your reward.'
          : 'Download the EcoSchool AI app and sign in with this same account to see the full code and claim your reward.',
      appUrl: cfg.PLAY_STORE_URL,
    };
  }

  function getAppReward(userId, platform) {
    const u = getUser(userId);
    const webEarned = webPhotoPoints(userId);
    if (!u.appReward) {
      return { unlocked: false, laptopPoints: webEarned, laptopGoal: cfg.WEB_PHOTO_POINTS_LIMIT, reward: cfg.APP_REWARD.label };
    }
    return { unlocked: true, laptopPoints: webEarned, laptopGoal: cfg.WEB_PHOTO_POINTS_LIMIT, ...rewardCard(u.appReward, platform) };
  }

  /** Only works from the phone app, with the student's own code. */
  function claimAppReward(userId, { platform, code }) {
    return withUserLock(userId, async () => {
      const u = getUser(userId);
      const t = now();
      if (!onApp(platform)) throw httpError(403, 'Open the EcoSchool AI app on your phone to claim this reward.');
      if (u.status !== 'active') throw httpError(403, 'Account under review');
      if (!u.appReward) throw httpError(404, 'No reward unlocked yet');
      if (u.appReward.claimedAt) throw httpError(409, 'Reward already claimed');
      if (String(code || '').trim().toUpperCase() !== u.appReward.code) throw httpError(400, 'That code doesn\'t match. Check it and try again.');

      const { bonusPoints, badge } = u.appReward.reward;
      if (bonusPoints > 0) {
        state.ledger.push({
          id: newId('led'), userId, type: 'bonus', ref: u.appReward.code, points: bonusPoints,
          status: 'pending', at: t, availableAt: t + cfg.HOLD_DAYS * DAY,
        });
      }
      if (badge && !u.badges.includes(badge)) u.badges.push(badge);
      u.appReward.claimedAt = t;
      save();
      return {
        ok: true,
        message: `🎉 Claimed! ${bonusPoints ? `+${bonusPoints} bonus points (unlocking in ${cfg.HOLD_DAYS} days)` : ''}${bonusPoints && badge ? ' and ' : ''}${badge ? `the ${badge} badge` : ''}.`,
        badges: u.badges,
        balance: getBalance(userId),
      };
    });
  }

  // ---------- History ----------

  // Scans that are just repeats or rejected junk don't appear in history
  const HIDDEN_FROM_HISTORY = new Set([
    'duplicate_photo', 'same_item_recently', 'photo_used_by_another_account', 'photo_of_screen_or_printout',
    'gallery_upload', 'low_confidence', 'unknown_category', 'account_banned', 'missing_image',
  ]);
  const NOTES = {
    learning_mode: 'Typed scan (learning only, no points)',
    too_fast: 'No points: scanned too quickly',
    daily_scan_limit: 'No points: daily scan limit reached',
    category_limit: 'No points: category limit for the day',
    daily_point_cap: 'No points: daily points maxed out',
    web_limit_reached: 'No points: laptop limit reached, continue in the app',
    no_matching_bin_drop: 'Bin drop not detected',
  };

  const inHistory = (s) => !!s.category && !s.reasons.some((r) => HIDDEN_FROM_HISTORY.has(r));

  function lastScanOfItem(userId, itemKey) {
    for (let i = state.scans.length - 1; i >= 0; i--) {
      const s = state.scans[i];
      if (s.userId === userId && s.itemKey === itemKey && inHistory(s)) return s;
    }
    return null;
  }

  const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: cfg.TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: true });
  const dateFmt = new Intl.DateTimeFormat('en-IN', { timeZone: cfg.TIME_ZONE, day: 'numeric', month: 'short' });
  function fmtWhen(at, t) {
    const clock = timeFmt.format(at).toLowerCase();
    const days = Math.round((startOfDay(t) - startOfDay(at)) / DAY);
    if (days === 0) return `today at ${clock}`;
    if (days === 1) return `yesterday at ${clock}`;
    return `on ${dateFmt.format(at)} at ${clock}`;
  }

  function historyEntry(s, t = now()) {
    const led = state.ledger.find((e) => e.type === 'scan' && e.ref === s.id);
    const repeat = s.reasons.find((r) => r.startsWith('repeat_category_x'));
    const notes = s.reasons.map((r) => NOTES[r]).filter(Boolean);
    if (repeat) notes.push(`${Math.round(Number(repeat.split('_x')[1]) * 100)}% points (repeat category)`);
    if (s.binVerified) notes.push('Bin-verified ✔');
    return {
      scanId: s.id,
      item: s.item,
      category: s.category,
      inputType: s.inputType,
      platform: s.platform || 'web',
      scannedAt: new Date(s.at).toISOString(),
      when: fmtWhen(s.at, t),
      pointsEarned: s.awarded,
      pointsStatus: led ? led.status : 'none',          // pending | confirmed | void | none
      unlocksAt: led && led.status === 'pending' ? new Date(led.availableAt).toISOString() : null,
      binVerified: s.binVerified,
      tip: s.tip || null,
      note: notes.join(' · ') || null,
    };
  }

  /** A student's own scan history, newest first. Pass `before` (ISO time) to load older pages. */
  function getHistory(userId, { limit = 50, before } = {}) {
    getUser(userId);
    const t = now();
    releaseMatured(t);
    const cutoff = before ? Date.parse(before) : Infinity;
    const out = [];
    for (let i = state.scans.length - 1; i >= 0 && out.length < Math.min(Number(limit) || 50, 200); i--) {
      const s = state.scans[i];
      if (s.userId === userId && s.at < cutoff && inHistory(s)) out.push(historyEntry(s, t));
    }
    return { userId, items: out, nextBefore: out.length ? out[out.length - 1].scannedAt : null };
  }

  // ---------- Balance ----------

  function releaseMatured(t) {
    for (const e of state.ledger) {
      if (e.status !== 'pending' || e.availableAt > t) continue;
      const u = state.users[e.userId];
      if (u && u.status === 'active') e.status = 'confirmed';
    }
  }

  function getBalance(userId) {
    const u = getUser(userId);
    const t = now();
    releaseMatured(t);
    const mine = state.ledger.filter((e) => e.userId === userId);
    const sum = (arr) => arr.reduce((s, e) => s + e.points, 0);
    const available = sum(mine.filter((e) => e.status === 'confirmed'));
    const pending = sum(mine.filter((e) => e.status === 'pending'));
    const nextUnlock = mine.filter((e) => e.status === 'pending').map((e) => e.availableAt).sort((a, b) => a - b)[0] || null;
    save();
    return {
      userId, status: u.status, available, pending, total: available + pending, badges: u.badges || [],
      availableRupees: Math.floor(available / cfg.POINTS_PER_RUPEE),
      nextUnlockAt: nextUnlock, canRedeem: redeemBlocker(u, available) === null,
      redeemBlockedReason: redeemBlocker(u, available),
    };
  }

  function redeemBlocker(u, available) {
    if (u.status !== 'active') return 'Account under review';
    if (!u.verified) return 'Teacher has not verified this account yet';
    if (!u.parent) return 'Parent consent needed';
    if (available < cfg.MIN_REDEEM_POINTS) return `Need at least ${cfg.MIN_REDEEM_POINTS} unlocked points`;
    return null;
  }

  // ---------- Redemption ----------

  function requestRedemption(userId, points) {
    return withUserLock(userId, async () => {
      const u = getUser(userId);
      const t = now();
      releaseMatured(t);
      if (state.redemptions.some((r) => r.userId === userId && ['awaiting_approval', 'processing'].includes(r.status))) {
        throw httpError(409, 'You already have a redemption in progress');
      }
      const available = state.ledger.filter((e) => e.userId === userId && e.status === 'confirmed').reduce((s, e) => s + e.points, 0);
      const blocker = redeemBlocker(u, available);
      if (blocker) throw httpError(403, blocker);

      const rupees = Math.floor(Number(points) / cfg.POINTS_PER_RUPEE);
      const cost = rupees * cfg.POINTS_PER_RUPEE;
      if (!rupees || cost < cfg.MIN_REDEEM_POINTS) throw httpError(400, `Minimum redemption is ${cfg.MIN_REDEEM_POINTS} points`);
      if (cost > available) throw httpError(400, 'Not enough unlocked points');
      const monthStart = startOfMonth(t);
      const spent = state.redemptions
        .filter((r) => r.userId === userId && r.createdAt >= monthStart && !['rejected', 'failed'].includes(r.status))
        .reduce((s, r) => s + r.amountRupees, 0);
      if (spent + rupees > cfg.MONTHLY_REDEEM_CAP_RUPEES) {
        throw httpError(400, `Monthly limit is ₹${cfg.MONTHLY_REDEEM_CAP_RUPEES}. You can redeem ₹${cfg.MONTHLY_REDEEM_CAP_RUPEES - spent} more this month.`);
      }

      const r = {
        id: newId('rdm'), userId, points: cost, amountRupees: rupees, status: 'awaiting_approval',
        createdAt: t, parentName: u.parent.name, parentPhone: u.parent.phone, providerRef: null, history: [],
      };
      state.redemptions.push(r);
      state.ledger.push({ id: newId('led'), userId, type: 'redeem', ref: r.id, points: -cost, status: 'confirmed', at: t, availableAt: t });
      save();
      return r;
    });
  }

  /** Admin approves → money goes out through the payout provider. */
  async function approveRedemption(redemptionId, { adminId, provider }) {
    const r = state.redemptions.find((x) => x.id === redemptionId);
    if (!r) throw httpError(404, 'Redemption not found');
    if (r.status !== 'awaiting_approval') throw httpError(409, `Redemption is ${r.status}`);
    const u = getUser(r.userId);
    if (u.status !== 'active') throw httpError(409, 'Student is under review; clear the review first');

    r.status = 'processing';
    r.history.push({ at: now(), event: `approved by ${adminId}` });
    save();
    try {
      const res = await provider.send({ referenceId: r.id, amountRupees: r.amountRupees, phone: r.parentPhone, name: r.parentName });
      r.providerRef = res.id || null;
      applyProviderStatus(r, res.status);
    } catch (err) {
      r.history.push({ at: now(), event: `provider error: ${err.message}` });
      failAndRefund(r, 'failed');
    }
    save();
    return r;
  }

  function rejectRedemption(redemptionId, { adminId, reason }) {
    const r = state.redemptions.find((x) => x.id === redemptionId);
    if (!r) throw httpError(404, 'Redemption not found');
    if (r.status !== 'awaiting_approval') throw httpError(409, `Redemption is ${r.status}`);
    r.history.push({ at: now(), event: `rejected by ${adminId}: ${reason || ''}` });
    failAndRefund(r, 'rejected');
    save();
    return r;
  }

  /** For webhooks (Razorpay payout.processed / reversed / failed) or manual "mark paid". */
  function updateRedemptionStatus(redemptionId, providerStatus, note) {
    const r = state.redemptions.find((x) => x.id === redemptionId);
    if (!r) throw httpError(404, 'Redemption not found');
    if (note) r.history.push({ at: now(), event: note });
    applyProviderStatus(r, providerStatus);
    save();
    return r;
  }

  function applyProviderStatus(r, s) {
    r.history.push({ at: now(), event: `provider status: ${s}` });
    if (s === 'processed') r.status = 'paid';
    else if (['reversed', 'failed', 'rejected', 'cancelled'].includes(s)) { if (r.status !== 'failed') failAndRefund(r, 'failed'); }
    else r.status = 'processing'; // queued / pending / processing / awaiting_manual
  }

  function failAndRefund(r, finalStatus) {
    r.status = finalStatus;
    const already = state.ledger.some((e) => e.type === 'refund' && e.ref === r.id);
    if (!already) {
      state.ledger.push({ id: newId('led'), userId: r.userId, type: 'refund', ref: r.id, points: r.points, status: 'confirmed', at: now(), availableAt: now() });
    }
  }

  const listRedemptions = (status) => state.redemptions.filter((r) => !status || r.status === status);

  // ---------- Admin & leaderboard ----------

  const userTotal = (userId) => state.ledger.reduce(
    (sum, e) => (e.userId === userId && (e.status === 'confirmed' || e.status === 'pending') ? sum + e.points : sum), 0);

  /** One-time: carry over points a student already had before the server took over. */
  function importStartingPoints(userId, pts, scanned = 0) {
    if (!userId || !(pts > 0)) return false;
    if (!state.users[userId]) registerUser({ userId });
    if (state.ledger.some((e) => e.userId === userId)) return false;
    state.users[userId].importedScanned = Math.max(0, Math.round(Number(scanned) || 0));
    state.ledger.push({ id: newId('led'), userId, type: 'migration', ref: 'scores.json', points: Math.round(pts), status: 'confirmed', at: now(), availableAt: now() });
    save();
    return true;
  }

  /** Admin /setpoints: make the student's total exactly `total`. */
  function adminSetPoints(userId, total, adminId) {
    if (!state.users[userId]) registerUser({ userId });
    const diff = Math.round(Number(total)) - userTotal(userId);
    if (diff !== 0) state.ledger.push({ id: newId('led'), userId, type: 'adjust', ref: `set by ${adminId}`, points: diff, status: 'confirmed', at: now(), availableAt: now() });
    save();
    return getBalance(userId);
  }

  /** Admin /resetscores: everyone back to 0 except `keepUserId`. */
  function resetPoints(keepUserId) {
    for (const e of state.ledger) if (e.userId !== keepUserId && (e.status === 'confirmed' || e.status === 'pending')) e.status = 'void';
    save();
  }

  /** { username: { points, scanned, updated } } — same shape the app's leaderboard already uses. */
  function leaderboard() {
    releaseMatured(now());
    const out = {};
    for (const [id, u] of Object.entries(state.users)) out[id] = { points: userTotal(id), scanned: u.importedScanned || 0, updated: 0 };
    for (const s of state.scans) {
      if (!out[s.userId]) continue;
      if (inHistory(s)) out[s.userId].scanned++;
      out[s.userId].updated = Math.max(out[s.userId].updated, s.at);
    }
    return out;
  }

  // ---------- Housekeeping ----------

  function prune(t) {
    const hashCut = t - cfg.HASH_MEMORY_DAYS * DAY;
    if (state.photoHashes.length && state.photoHashes[0].at < hashCut) state.photoHashes = state.photoHashes.filter((h) => h.at >= hashCut);
    const dropCut = t - DAY;
    if (state.binDrops.length && state.binDrops[0].at < dropCut) state.binDrops = state.binDrops.filter((d) => d.at >= dropCut);
  }

  function publicUser(u) {
    return { id: u.id, schoolId: u.schoolId, verified: u.verified, hasParentConsent: !!u.parent, status: u.status, risk: u.risk, riskLog: u.riskLog.slice(-10) };
  }

  return {
    config: cfg,
    registerUser, verifyStudent, recordParentConsent, clearReview, banUser, listFlagged,
    registerBinDrop, processScan, getBalance, getHistory, getAppReward, claimAppReward,
    importStartingPoints, adminSetPoints, resetPoints, leaderboard,
    requestRedemption, approveRedemption, rejectRedemption, updateRedemptionStatus, listRedemptions,
    _state: () => state,
  };
}

// ---------- Helpers ----------

/** 64-bit difference hash: survives resizing, recompression, small crops & brightness changes. */
async function hashImage(buffer) {
  if (!sharp) throw new Error("Photo hashing needs the 'sharp' package: npm install sharp");
  const { data } = await sharp(buffer).rotate().grayscale().resize(9, 8, { fit: 'fill' }).raw()
    .toBuffer({ resolveWithObject: true });
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) bits = (bits << 1n) | (data[y * 9 + x] > data[y * 9 + x + 1] ? 1n : 0n);
  }
  return bits.toString(16).padStart(16, '0');
}

function hamming(a, b) {
  let x = BigInt('0x' + a) ^ BigInt('0x' + b);
  let count = 0;
  while (x) { count += Number(x & 1n); x >>= 1n; }
  return count;
}

/**
 * Reduce an item name to its main noun, singular: "AA Battery", "used batteries"
 * and "old phone battery" all become "battery". One reward per item type per day.
 */
function normalizeItem(item) {
  if (!item) return null;
  const words = String(item).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((w) => w && !/^(a|an|the|of|some|empty|used|old|new|small|big|large|broken|half|piece|pieces|bit|bits)$/.test(w));
  if (!words.length) return null;
  const head = words[words.length - 1];
  if (/ies$/.test(head)) return head.slice(0, -3) + 'y';
  if (/(ch|sh|x|ss)es$/.test(head)) return head.slice(0, -2);
  if (/[^s]s$/.test(head)) return head.slice(0, -1);
  return head;
}

function aOrAn(item) {
  const name = String(item).trim();
  const lower = name.toLowerCase();
  if (/^(the |this |these |your )/.test(lower)) return name;
  return `${/^[aeiou]/.test(lower) ? 'an' : 'a'} ${/^[A-Z][a-z]/.test(name) ? lower : name}`;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

module.exports = { createPointsEngine, hashImage, hamming, DEFAULT_CONFIG };
