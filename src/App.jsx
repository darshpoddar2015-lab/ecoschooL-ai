import { useState, useRef, useEffect } from "react";

// Surfaces and text use CSS variables so dark mode can swap them (see index.css)
const C = {
  green: "#00c853", darkGreen: "#1b5e20", medGreen: "#2e7d32",
  lightGreen: "var(--eco-tint-green)", bg: "var(--eco-bg)", white: "var(--eco-surface)",
  gray: "var(--eco-muted)", dark: "var(--eco-text)",
  greenText: "var(--eco-green-text)",
};

const categoryColors = {
  "Wet Waste": "#43a047", "E-Waste": "#e53935", "Recyclable Waste": "#1e88e5",
  "Dry Waste": "#fb8c00", "Hazardous Waste": "#8e24aa",
  "Medical Waste": "#d81b60", "Non-Recyclable Waste": "#6d4c41",
};

// UN SDGs each waste category supports, with official SDG colours
const SDGS = {
  3: { name: "Good Health", color: "#4C9F38" },
  6: { name: "Clean Water", color: "#26BDE2" },
  11: { name: "Sustainable Cities", color: "#FD9D24" },
  12: { name: "Responsible Consumption", color: "#BF8B2E" },
  13: { name: "Climate Action", color: "#3F7E44" },
  14: { name: "Life Below Water", color: "#0A97D9" },
  15: { name: "Life on Land", color: "#56C02B" },
};
const categorySdgs = {
  "Wet Waste": [12, 13, 15], "E-Waste": [12, 3, 6], "Recyclable Waste": [12, 14, 11],
  "Dry Waste": [12, 11], "Hazardous Waste": [3, 6, 12],
  "Medical Waste": [3, 6, 11], "Non-Recyclable Waste": [12, 11, 14],
};

const tips = [
  "Recycling one can saves energy to power a TV for 3 hours! 📺",
  "A plastic bottle takes 450 years to decompose. ♻️",
  "Food waste in landfills creates methane! 🌿",
  "E-waste contains gold and silver — recycle it! 🔋",
  "One tonne of paper recycled saves 17 trees! 🌳",
];

const ADMIN_USER = "beluga";
const ADMIN_PASS = "beluga";

const RANKS = [
  { name: "🌱 Seedling",      min: 0 },
  { name: "🌿 Sprout",        min: 50 },
  { name: "🍃 Sapling",       min: 150 },
  { name: "🌲 Forest Guard",  min: 300 },
  { name: "♻️ Recycler",      min: 500 },
  { name: "🌍 Eco Warrior",   min: 750 },
  { name: "🔬 Eco Scientist", min: 1000 },
  { name: "🏆 Eco Champion",  min: 1500 },
  { name: "🌟 Eco Legend",    min: 2500 },
  { name: "👑 Eco God",       min: 5000 },
];

const getLevel = (pts) => {
  for (let i = RANKS.length - 1; i >= 0; i--) {
    if (pts >= RANKS[i].min) return RANKS[i].name;
  }
  return RANKS[0].name;
};

const RANK_MAP = {
  seedling: "🌱 Seedling", sprout: "🌿 Sprout", sapling: "🍃 Sapling",
  "forest guard": "🌲 Forest Guard", forestguard: "🌲 Forest Guard",
  recycler: "♻️ Recycler",
  "eco warrior": "🌍 Eco Warrior", ecowarrior: "🌍 Eco Warrior",
  "eco scientist": "🔬 Eco Scientist", ecoscientist: "🔬 Eco Scientist",
  "eco champion": "🏆 Eco Champion", ecochampion: "🏆 Eco Champion",
  "eco legend": "🌟 Eco Legend", ecolegend: "🌟 Eco Legend",
  "eco god": "👑 Eco God", ecogod: "👑 Eco God",
};


// "AA Battery", "used batteries", "old phone battery" -> "battery"
const STOP_WORDS = new Set(["a","an","the","of","some","empty","used","old","new","small","big","large","broken","half","piece","pieces","bit","bits"]);
const itemKey = (name) => {
  const words = String(name || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !STOP_WORDS.has(w));
  const head = words[words.length - 1] || "";
  if (/ies$/.test(head)) return head.slice(0, -3) + "y";
  if (/(ch|sh|x|ss)es$/.test(head)) return head.slice(0, -2);
  if (/[^s]s$/.test(head)) return head.slice(0, -1);
  return head;
};
const SAME_ITEM_WINDOW_MS = 24 * 60 * 60 * 1000;
// "android" inside the Play Store app (Capacitor), "web" on the website / laptop
const PLATFORM = window.Capacitor?.isNativePlatform?.() ? (window.Capacitor.getPlatform?.() || "android") : "web";
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.ecoschool.ai";
const getDeviceId = () => {
  let id = localStorage.getItem("eco_device_id");
  if (!id) { id = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`; localStorage.setItem("eco_device_id", id); }
  return id;
};
const formatWhen = (at) => {
  const d = new Date(at), now = new Date();
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  const dayDiff = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (dayDiff === 0) return `today at ${time}`;
  if (dayDiff === 1) return `yesterday at ${time}`;
  return `on ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} at ${time}`;
};

export default function App() {
  const [loggedIn, setLoggedIn] = useState(!!localStorage.getItem("eco_user"));
  const [username, setUsername] = useState(localStorage.getItem("eco_user") || "");
  const [loginInput, setLoginInput] = useState("");
  const [passInput, setPassInput] = useState("");
  const [loginStep, setLoginStep] = useState("username");
  const [loginError, setLoginError] = useState("");
  const [admins, setAdmins] = useState(["beluga", "devansh"]);
  const isAdmin = admins.includes(username);
  const API = import.meta.env.VITE_API_URL || `http://${window.location.hostname}:3001`;

  const [theme, setTheme] = useState(() => localStorage.getItem("eco_theme") || "system");
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches || false);
  const isDark = theme === "dark" || (theme === "system" && systemDark);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (e) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", isDark ? "#0f1712" : "#1b5e20");
    localStorage.setItem("eco_theme", theme);
  }, [isDark, theme]);
  const toggleTheme = () => setTheme(isDark ? "light" : "dark");

  const [tab, setTab] = useState("home");
  const [historyHighlight, setHistoryHighlight] = useState(null); // { at, message }
  const [badges, setBadges] = useState([]);
  const [appReward, setAppReward] = useState(null);   // website → app reward (from the server)
  const [claimMsg, setClaimMsg] = useState("");
  const highlightRef = useRef(null);
  useEffect(() => {
    if (!historyHighlight || tab !== "history") return;
    setTimeout(() => highlightRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
    const t = setTimeout(() => setHistoryHighlight(null), 9000);
    return () => clearTimeout(t);
  }, [historyHighlight, tab]);
  const DEFAULT_TABS = ["home","scan","history","leaderboard","chat","dms","feedback","support"];
  const [tabOrder, setTabOrder] = useState(() => {
    try { const s = JSON.parse(localStorage.getItem("eco_tab_order")); return Array.isArray(s) && s.length === 8 ? s : null; } catch { return null; }
  });
  const [waste, setWaste] = useState("");
  const [result, setResult] = useState(null);
  const [recyclerResult, setRecyclerResult] = useState(null);
  const [recyclerLoading, setRecyclerLoading] = useState(false);
  const [scanMode, setScanMode] = useState(null);
  const [points, setPoints] = useState(() => Number(localStorage.getItem(`eco_points_${localStorage.getItem("eco_user")}`) || 0));
  const [streak] = useState(3);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState(() => JSON.parse(localStorage.getItem(`eco_history_${localStorage.getItem("eco_user")}`) || "[]"));
  const [preview, setPreview] = useState(null);
  const [notifEnabled, setNotifEnabled] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);
  const [listening, setListening] = useState(false);
  const fileRef = useRef();
  const cameraRef = useRef();

  const [spectatorTarget, setSpectatorTarget] = useState(null);

  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [banned, setBanned] = useState([]);
  const [roles, setRoles] = useState(() => JSON.parse(localStorage.getItem("eco_roles") || "{}"));
  const [rankOverrides, setRankOverrides] = useState(() => JSON.parse(localStorage.getItem("eco_rank_overrides") || "{}"));
  const chatEndRef = useRef();

  const currentUser = localStorage.getItem("eco_user") || "";
  const [dms, setDms] = useState(() => JSON.parse(localStorage.getItem(`eco_dm_${currentUser}`) || "[]"));
  const [dmRead, setDmRead] = useState(() => Number(localStorage.getItem(`eco_dm_read_${currentUser}`) || 0));

  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackHover, setFeedbackHover] = useState(0);
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackCategory, setFeedbackCategory] = useState("General");
  const [allFeedbacks, setAllFeedbacks] = useState(() => JSON.parse(localStorage.getItem("eco_feedbacks") || "[]"));
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);

  const [openFaq, setOpenFaq] = useState(null);
  const [serverScores, setServerScores] = useState({});
  const [news, setNews] = useState([]);
  const [newsLoading, setNewsLoading] = useState(false);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);
  useEffect(() => {
    if (!loggedIn) return;
    const fetchChat = async () => { try { const r = await fetch(`${API}/api/chat`); setMessages(await r.json()); } catch {} };
    fetchChat();
    const i = setInterval(fetchChat, 2500);
    return () => clearInterval(i);
  }, [loggedIn]);
  useEffect(() => {
    if (!loggedIn) return;
    fetch(`${API}/api/admins`).then((r) => r.json()).then(setAdmins).catch(() => {});
    const i = setInterval(() => fetch(`${API}/api/admins`).then((r) => r.json()).then(setAdmins).catch(() => {}), 5000);
    return () => clearInterval(i);
  }, [loggedIn]);
  useEffect(() => {
    if (!loggedIn) return;
    fetch(`${API}/api/banned`).then((r) => r.json()).then(setBanned).catch(() => {});
    const i = setInterval(() => fetch(`${API}/api/banned`).then((r) => r.json()).then(setBanned).catch(() => {}), 5000);
    return () => clearInterval(i);
  }, [loggedIn]);
  useEffect(() => {
    if (!loggedIn) return;
    const fetchScores = async () => { try { const r = await fetch(`${API}/api/scores`); setServerScores(await r.json()); } catch {} };
    fetchScores();
    const i = setInterval(fetchScores, 10000);
    return () => clearInterval(i);
  }, [loggedIn]);
  // Points live on the server now; the phone only displays them
  const refreshPoints = async (name = username) => {
    if (!name) return;
    try {
      const seed = Number(localStorage.getItem(`eco_points_${name}`) || 0);
      const d = await (await fetch(`${API}/api/points/${encodeURIComponent(name)}?platform=${PLATFORM}&seed=${seed}&scanned=${history.length}`)).json();
      if (typeof d.total === "number") setPoints(d.total);
      setBadges(d.badges || []);
      setAppReward(d.appReward || null);
    } catch {}
  };
  useEffect(() => { if (loggedIn && username) refreshPoints(); }, [loggedIn, username]);
  const claimReward = async () => {
    try {
      const r = await fetch(`${API}/api/reward/claim`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user: username, platform: PLATFORM, code: appReward?.code }),
      });
      const d = await r.json();
      setClaimMsg(r.ok ? d.message : `❌ ${d.error}`);
      refreshPoints();
    } catch { setClaimMsg("❌ Could not reach the server. Try again."); }
  };
  useEffect(() => {
    if (!loggedIn) return;
    if ("Notification" in window) {
      if (Notification.permission === "granted") setNotifEnabled(true);
      else if (Notification.permission === "default") {
        Notification.requestPermission().then((p) => { if (p === "granted") { setNotifEnabled(true); new Notification("EcoSchool AI 🌱", { body: "Notifications enabled! ♻️" }); } });
      }
    }
  }, [loggedIn]);
  useEffect(() => {
    if (!loggedIn) return;
    setNewsLoading(true);
    fetch(`${API}/api/news`).then((r) => r.json()).then((d) => { setNews(Array.isArray(d) ? d : []); setNewsLoading(false); }).catch(() => setNewsLoading(false));
  }, [loggedIn]);
  useEffect(() => { localStorage.setItem("eco_roles", JSON.stringify(roles)); }, [roles]);
  useEffect(() => { localStorage.setItem("eco_rank_overrides", JSON.stringify(rankOverrides)); }, [rankOverrides]);
  useEffect(() => { localStorage.setItem("eco_feedbacks", JSON.stringify(allFeedbacks)); }, [allFeedbacks]);
  useEffect(() => {
    if (username) {
      localStorage.setItem(`eco_history_${username}`, JSON.stringify(history));
      localStorage.setItem(`eco_points_${username}`, points);
    }
  }, [history, points]);
  useEffect(() => {
    if (username) {
      localStorage.setItem(`eco_dm_${username}`, JSON.stringify(dms));
      localStorage.setItem(`eco_dm_read_${username}`, dmRead);
    }
  }, [dms, dmRead]);

  const isFakeUser = (name) => (JSON.parse(localStorage.getItem("eco_fake_users") || "[]")).includes(name);
  const getPasswords = () => JSON.parse(localStorage.getItem("eco_passwords") || "{}");

  const doLogin = (name) => {
    localStorage.setItem("eco_user", name);
    registerUser(name);
    setUsername(name);
    setHistory(JSON.parse(localStorage.getItem(`eco_history_${name}`) || "[]"));
    setPoints(Number(localStorage.getItem(`eco_points_${name}`) || 0));
    setDms(JSON.parse(localStorage.getItem(`eco_dm_${name}`) || "[]"));
    setDmRead(Number(localStorage.getItem(`eco_dm_read_${name}`) || 0));
    setLoggedIn(true);
  };

  const registerUser = (name) => {
    const users = JSON.parse(localStorage.getItem("eco_all_users") || "[]");
    if (!users.includes(name)) localStorage.setItem("eco_all_users", JSON.stringify([...users, name]));
  };

  const handleLoginStep1 = () => {
    const name = loginInput.trim();
    if (!name) return setLoginError("Please enter a username!");
    if (name === ADMIN_USER) { setLoginStep("adminpass"); setLoginError(""); return; }
    if (isFakeUser(name)) { setLoginError("❌ This username is reserved."); return; }
    const passwords = getPasswords();
    setLoginStep(passwords[name] ? "password" : "setpassword");
    setLoginError("");
  };

  const handleLoginPassword = () => {
    const name = loginInput.trim();
    if (passInput === getPasswords()[name]) doLogin(name);
    else setLoginError("❌ Wrong password!");
  };

  const handleSetPassword = () => {
    if (passInput.length < 3) return setLoginError("Password must be at least 3 characters!");
    const name = loginInput.trim();
    const passwords = getPasswords();
    passwords[name] = passInput;
    localStorage.setItem("eco_passwords", JSON.stringify(passwords));
    doLogin(name);
  };

  const handleAdminLogin = () => {
    if (passInput === ADMIN_PASS) doLogin(ADMIN_USER);
    else setLoginError("❌ Wrong admin password!");
  };

  const logout = () => {
    localStorage.removeItem("eco_user");
    setLoggedIn(false); setUsername(""); setLoginInput(""); setPassInput("");
    setLoginStep("username"); setLoginError(""); setSpectatorTarget(null);
  };

  const goBack = () => { setLoginStep("username"); setPassInput(""); setLoginError(""); };

  const enterSpectator = (name) => {
    setSpectatorTarget({
      name,
      pts: Number(localStorage.getItem(`eco_points_${name}`) || 0),
      history: JSON.parse(localStorage.getItem(`eco_history_${name}`) || "[]"),
      role: JSON.parse(localStorage.getItem("eco_roles") || "{}")[name] || null,
      rankOverride: JSON.parse(localStorage.getItem("eco_rank_overrides") || "{}")[name] || null,
    });
  };

  const refreshSpectator = (name) => { if (spectatorTarget?.name === name) enterSpectator(name); };

  const postMsg = (msg) => fetch(`${API}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) });
  const sysPost = (text) => postMsg({ id: Date.now(), user: "System", text, system: true, time: new Date().toLocaleTimeString() });

  const sendMessage = async () => {
    const text = chatInput.trim();
    if (!text) return;
    if (banned.includes(username)) { setChatInput(""); return alert("You are banned from chat!"); }

    if (text.startsWith("/") && isAdmin) {
      const parts = text.split(" ");
      const cmd = parts[0].toLowerCase();
      if (cmd === "/ban" && parts[1]) {
        await fetch(`${API}/api/banned/${parts[1]}`, { method: "POST" });
        setBanned((p) => [...new Set([...p, parts[1]])]);
        await sysPost(`🔨 ${parts[1]} has been banned.`);
      } else if (cmd === "/unban" && parts[1]) {
        await fetch(`${API}/api/banned/${parts[1]}`, { method: "DELETE" });
        setBanned((p) => p.filter((u) => u !== parts[1]));
        await sysPost(`✅ ${parts[1]} has been unbanned.`);
      } else if (cmd === "/role" && parts[1] && parts[2]) {
        const role = parts.slice(2).join(" ");
        setRoles((p) => ({ ...p, [parts[1]]: role }));
        await sysPost(`🎭 ${parts[1]} given role: ${role}`);
      } else if (cmd === "/rank" && parts[1] && parts[2]) {
        const rankInput = parts.slice(2).join(" ").toLowerCase();
        const rank = RANK_MAP[rankInput] || parts.slice(2).join(" ");
        setRankOverrides((p) => ({ ...p, [parts[1]]: rank }));
        await sysPost(`⭐ ${parts[1]}'s rank set to: ${rank}`);
      } else if (cmd === "/kick" && parts[1]) {
        await fetch(`${API}/api/chat/user/${parts[1]}`, { method: "DELETE" });
        await sysPost(`👢 ${parts[1]} has been kicked.`);
      } else if (cmd === "/clear") {
        await fetch(`${API}/api/chat`, { method: "DELETE" });
        setMessages([]); setChatInput(""); return;
      } else if (cmd === "/announce") {
        await sysPost(`📢 ANNOUNCEMENT: ${parts.slice(1).join(" ")}`);
      } else if (cmd === "/spectate" && parts[1]) {
        const target = parts[1];
        const allUsers = JSON.parse(localStorage.getItem("eco_all_users") || "[]");
        if (!allUsers.includes(target)) await sysPost(`❌ User "${target}" not found.`);
        else { enterSpectator(target); await sysPost(`👁️ Now spectating ${target}.`); }
      } else if (cmd === "/setpoints" && parts[1] && parts[2]) {
        const target = parts[1]; const amt = Number(parts[2]);
        if (isNaN(amt)) { await sysPost("❌ Invalid amount."); }
        else {
          const r = await fetch(`${API}/api/points/admin-set`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ admin: username, target, points: amt }),
          }).catch(() => null);
          if (!r || !r.ok) { await sysPost("❌ Could not set points (server says admins only)."); }
          else {
            localStorage.setItem(`eco_points_${target}`, amt);
            if (target === username) setPoints(amt);
            refreshSpectator(target);
            await sysPost(`⭐ ${target}'s points set to ${amt}.`);
          }
        }
      } else if (cmd === "/setscanned" && parts[1] && parts[2]) {
        const target = parts[1]; const amt = Number(parts[2]);
        if (isNaN(amt)) { await sysPost("❌ Invalid amount."); }
        else {
          const hist = JSON.parse(localStorage.getItem(`eco_history_${target}`) || "[]");
          const newHist = amt > hist.length
            ? [...hist, ...Array.from({ length: amt - hist.length }, (_, i) => ({ ...WASTE_POOL[i % WASTE_POOL.length], time: "12:00 PM" }))]
            : hist.slice(0, amt);
          localStorage.setItem(`eco_history_${target}`, JSON.stringify(newHist));
          if (target === username) setHistory(newHist);
          refreshSpectator(target);
          await sysPost(`📦 ${target}'s scanned count set to ${amt}.`);
        }
      } else if (cmd === "/dm" && parts[1] && parts[2]) {
        const target = parts[1]; const msg = parts.slice(2).join(" ");
        const existing = JSON.parse(localStorage.getItem(`eco_dm_${target}`) || "[]");
        const dm = { id: Date.now(), from: "Admin 👑", text: msg, time: new Date().toLocaleTimeString() };
        localStorage.setItem(`eco_dm_${target}`, JSON.stringify([...existing, dm]));
        if (target === username) setDms((p) => [...p, dm]);
        await sysPost(`📬 Private message sent to ${target}.`);
      } else if (cmd === "/makeadmin" && parts[1]) {
        await fetch(`${API}/api/admins/${parts[1]}`, { method: "POST" });
        setAdmins((p) => [...new Set([...p, parts[1]])]);
        await sysPost(`👑 ${parts[1]} has been promoted to Admin!`);
      } else if (cmd === "/removeadmin" && parts[1]) {
        if (parts[1] === "beluga") await sysPost("❌ Cannot remove the main admin.");
        else {
          await fetch(`${API}/api/admins/${parts[1]}`, { method: "DELETE" });
          setAdmins((p) => p.filter((a) => a !== parts[1]));
          await sysPost(`🚫 ${parts[1]}'s admin has been removed.`);
        }
      } else if (cmd === "/movetab" && parts[1] && parts[2]) {
        const tabId = parts[1].toLowerCase();
        const pos = parseInt(parts[2]) - 1;
        const validIds = ["home","scan","history","leaderboard","chat","dms","feedback","support"];
        if (!validIds.includes(tabId)) { await sysPost(`❌ Unknown tab "${tabId}". Valid: ${validIds.join(", ")}`); }
        else if (isNaN(pos) || pos < 0 || pos > 7) { await sysPost("❌ Position must be 1–8."); }
        else {
          const current = tabOrder ? [...tabOrder] : [...DEFAULT_TABS];
          const from = current.indexOf(tabId);
          current.splice(from, 1);
          current.splice(pos, 0, tabId);
          setTabOrder(current);
          localStorage.setItem("eco_tab_order", JSON.stringify(current));
          await sysPost(`🔀 Moved "${tabId}" to position ${pos + 1}. Order: ${current.join(", ")}`);
        }
      } else if (cmd === "/resetscores") {
        await fetch(`${API}/api/scores?keep=${encodeURIComponent(username)}`, { method: "DELETE" });
        const fresh = {};
        if (serverScores[username]) fresh[username] = serverScores[username];
        setServerScores(fresh);
        await sysPost(`🗑️ All scores cleared (kept ${username}'s score).`);
      } else if (cmd === "/resettabs") {
        setTabOrder(null);
        localStorage.removeItem("eco_tab_order");
        await sysPost("🔄 Tab order reset to default.");
      } else if (cmd === "/help") {
        await sysPost(`Commands: /ban /unban /role [u] [r] /rank [u] [r] /kick /clear /announce /spectate [u] /setpoints [u] [n] /setscanned [u] [n] /dm [u] [msg] /makeadmin [u] /removeadmin [u] /movetab [tab] [1-8] /resettabs /resetscores`);
      } else {
        await sysPost(`❌ Unknown command: ${cmd}`);
      }
      setChatInput(""); return;
    }

    if (text.startsWith("/") && !isAdmin) {
      await sysPost("❌ Only admins can use commands.");
      setChatInput(""); return;
    }

    const msg = {
      id: Date.now(), user: username, text,
      role: roles[username] || null,
      level: rankOverrides[username] || levelName,
      isAdmin: admins.includes(username),
      time: new Date().toLocaleTimeString(),
    };
    const res = await postMsg(msg);
    if (res.status === 403) { alert("🔨 You are banned from chat!"); setChatInput(""); return; }
    setMessages((p) => [...p, msg]);
    setChatInput("");
  };

  const rotateTip = () => setTipIndex((i) => (i + 1) % tips.length);

  const enableNotifications = async () => {
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      setNotifEnabled(true);
      new Notification("EcoSchool AI 🌱", { body: "Daily reminders enabled! ♻️" });
    }
  };

  const handleResult = (data, itemName) => {
    const name = itemName || data.item || "Unknown";
    const key = itemKey(name);
    const now = Date.now();
    const s = data.scoring; // the server's decision (missing only if talking to an old server)
    if (data.balance) { setPoints(data.balance.total); setBadges(data.balance.badges || []); }
    if (s?.appReward) refreshPoints();
    const localEarlier = key && history.find((h) => h.at && now - h.at < SAME_ITEM_WINDOW_MS
      && itemKey(h.item) === key && h.category === data.category);
    if (s ? s.alreadyScanned : localEarlier) {
      const target = localEarlier || history.find((h) => itemKey(h.item) === itemKey(s.alreadyScanned.item));
      setResult(null);
      setHistoryHighlight({
        at: target?.at ?? null,
        message: s
          ? s.message.replace(" Opening it in your history.", " No points for the same item within 24 hours. Here it is in your history:")
          : `You already scanned ${localEarlier.item} ${formatWhen(localEarlier.at)} and earned ${localEarlier.points} points. No points for the same item within 24 hours. Here it is in your history:`,
      });
      setTab("history");
      return;
    }
    const awarded = s ? s.awarded : data.points;
    setResult({ ...data, points: awarded, pointsMessage: s && (s.awarded === 0 || s.appReward) ? s.message : null });
    if (!s) setPoints((p) => p + data.points);
    setHistory((p) => [{ item: name, ...data, points: awarded, at: now, time: new Date(now).toLocaleTimeString() }, ...p.slice(0, 19)]);
  };

  const analyzeWaste = async () => {
    if (!waste.trim()) return;
    setLoading(true); setResult(null); setRecyclerResult(null); setPreview(null); setScanMode("waste");
    try {
      const res = await fetch(`${API}/api/classify-waste`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item: waste, user: username, deviceId: getDeviceId(), platform: PLATFORM, seed: points, seedScanned: history.length }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      handleResult(data, waste); setWaste("");
    } catch { setResult({ category: "Error", emoji: "❓", tip: "Could not classify", points: 0 }); }
    finally { setLoading(false); }
  };

  const findRecyclers = async () => {
    if (!waste.trim()) return;
    setRecyclerLoading(true); setRecyclerResult(null); setResult(null); setPreview(null); setScanMode("recyclers");
    try {
      const res = await fetch(`${API}/api/find-recyclers`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item: waste }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setRecyclerResult(data); setWaste("");
    } catch { setRecyclerResult({ error: true }); }
    finally { setRecyclerLoading(false); }
  };

  const startVoice = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return alert("Voice input not supported on this browser.");
    const r = new SR(); r.lang = "en-IN"; r.interimResults = false; r.maxAlternatives = 1;
    r.onstart = () => setListening(true);
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    r.onresult = (e) => setWaste(e.results[0][0].transcript);
    r.start();
  };

  const resizeImage = (file) => new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const MAX = 800;
      let { width: w, height: h } = img;
      if (w > MAX || h > MAX) { const s = MAX / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.src = url;
  });

  const analyzeImage = async (file, fromCamera = false) => {
    setLoading(true); setResult(null); setRecyclerResult(null); setScanMode("waste");
    try {
      const base64 = await resizeImage(file);
      setPreview(base64);
      const res = await fetch(`${API}/api/classify-image`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: base64, user: username, deviceId: getDeviceId(), platform: PLATFORM, capturedInApp: fromCamera, seed: points, seedScanned: history.length }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      handleResult(data, data.item);
    } catch { setResult({ category: "Error", emoji: "❓", tip: "Could not classify image", points: 0 }); }
    finally { setLoading(false); }
  };

  const levelName = rankOverrides[username] || getLevel(points);

  const getLeaderboard = () => {
    const overrides = JSON.parse(localStorage.getItem("eco_rank_overrides") || "{}");
    const rolesData = JSON.parse(localStorage.getItem("eco_roles") || "{}");
    return Object.entries(serverScores)
      .map(([name, data]) => ({
        name,
        pts: data.points || 0,
        scanned: data.scanned || 0,
        isAdmin: admins.includes(name),
        isFake: false,
        role: rolesData[name] || null,
        level: overrides[name] || getLevel(data.points || 0),
      }))
      .sort((a, b) => b.pts - a.pts);
  };

  const submitFeedback = async () => {
    if (!feedbackRating) return alert("Please select a star rating!");
    const entry = {
      id: Date.now(), user: username, rating: feedbackRating,
      category: feedbackCategory, text: feedbackText.trim(),
      time: new Date().toLocaleDateString(),
    };
    setAllFeedbacks((p) => [entry, ...p]);
    try {
      await fetch(`${API}/api/send-feedback`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...entry, to: "darshpoddar2015@gmail.com" }),
      });
    } catch {}
    setFeedbackRating(0); setFeedbackText(""); setFeedbackCategory("General");
    setFeedbackSubmitted(true);
    setTimeout(() => setFeedbackSubmitted(false), 3000);
  };

  const unreadDms = dms.length - dmRead;

  const inputStyle = {
    width: "100%", padding: "13px 14px", fontSize: 15,
    borderRadius: 12, border: "1.5px solid var(--eco-border)",
    outline: "none", boxSizing: "border-box", marginBottom: 12,
    background: C.white, color: C.dark,
  };
  const btnStyle = (bg) => ({
    width: "100%", padding: 14, background: bg, color: "white",
    border: "none", borderRadius: 12, fontSize: 16, fontWeight: 700, cursor: "pointer",
  });

  if (!loggedIn) return (
    <div style={{ background: `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: C.white, borderRadius: 24, padding: 32, width: "100%", maxWidth: 380, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ fontSize: 56, marginBottom: 8 }}>🌱</div>
          <h2 style={{ margin: 0, color: C.greenText, fontSize: 26, fontWeight: 800 }}>EcoSchool AI</h2>
          <p style={{ color: C.gray, fontSize: 14, margin: "6px 0 0" }}>learn. grow. thrive.</p>
        </div>

        {loginStep === "username" && <>
          <p style={{ fontWeight: 700, color: C.dark, marginBottom: 8 }}>Enter your username</p>
          <input value={loginInput} onChange={(e) => setLoginInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleLoginStep1()}
            placeholder="e.g. Arjun, Priya..." style={inputStyle} />
          {loginError && <p style={{ color: "red", fontSize: 13, marginBottom: 8 }}>{loginError}</p>}
          <button onClick={handleLoginStep1} style={btnStyle(`linear-gradient(135deg, ${C.darkGreen}, ${C.green})`)}>Continue →</button>
        </>}

        {loginStep === "adminpass" && <>
          <div style={{ background: "var(--eco-tint-orange)", borderRadius: 12, padding: 12, marginBottom: 16, textAlign: "center" }}>
            <p style={{ margin: 0, fontWeight: 700, color: "var(--eco-orange-text)" }}>👑 Admin Login</p>
          </div>
          <input value={passInput} onChange={(e) => setPassInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdminLogin()}
            type="password" placeholder="Admin password" style={inputStyle} />
          {loginError && <p style={{ color: "red", fontSize: 13, marginBottom: 8 }}>{loginError}</p>}
          <button onClick={handleAdminLogin} style={btnStyle("#e65100")}>Login as Admin 👑</button>
          <button onClick={goBack} style={{ width: "100%", padding: 10, background: "none", border: "none", color: C.gray, cursor: "pointer", marginTop: 8 }}>← Back</button>
        </>}

        {loginStep === "password" && <>
          <div style={{ background: C.lightGreen, borderRadius: 12, padding: 12, marginBottom: 16, textAlign: "center" }}>
            <p style={{ margin: 0, fontWeight: 700, color: C.greenText }}>Welcome back, {loginInput.trim()}! 👋</p>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: C.gray }}>Enter your password</p>
          </div>
          <input value={passInput} onChange={(e) => setPassInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleLoginPassword()}
            type="password" placeholder="Your password" style={inputStyle} />
          {loginError && <p style={{ color: "red", fontSize: 13, marginBottom: 8 }}>{loginError}</p>}
          <button onClick={handleLoginPassword} style={btnStyle(`linear-gradient(135deg, ${C.darkGreen}, ${C.green})`)}>Login 🚀</button>
          <button onClick={goBack} style={{ width: "100%", padding: 10, background: "none", border: "none", color: C.gray, cursor: "pointer", marginTop: 8 }}>← Back</button>
        </>}

        {loginStep === "setpassword" && <>
          <div style={{ background: "var(--eco-tint-blue)", borderRadius: 12, padding: 12, marginBottom: 16, textAlign: "center" }}>
            <p style={{ margin: 0, fontWeight: 700, color: "var(--eco-blue-text)" }}>🎉 New account: {loginInput.trim()}</p>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: C.gray }}>Create a password to protect your progress</p>
          </div>
          <input value={passInput} onChange={(e) => setPassInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSetPassword()}
            type="password" placeholder="Create a password (min 3 chars)" style={inputStyle} />
          {loginError && <p style={{ color: "red", fontSize: 13, marginBottom: 8 }}>{loginError}</p>}
          <button onClick={handleSetPassword} style={btnStyle(`linear-gradient(135deg, ${C.darkGreen}, ${C.green})`)}>Create Account 🌱</button>
          <button onClick={goBack} style={{ width: "100%", padding: 10, background: "none", border: "none", color: C.gray, cursor: "pointer", marginTop: 8 }}>← Back</button>
        </>}
      </div>
    </div>
  );

  return (
    <div style={{ background: C.bg, minHeight: "100dvh", width: "100%", fontFamily: "'Segoe UI', sans-serif", paddingBottom: 80 }}>
      <style>{`
        @keyframes fadeInUp { from { opacity:0; transform:translateY(18px); } to { opacity:1; transform:translateY(0); } }
        @keyframes fadeIn   { from { opacity:0; } to { opacity:1; } }
        @keyframes pop      { 0%{transform:scale(0.85);opacity:0} 70%{transform:scale(1.04)} 100%{transform:scale(1);opacity:1} }
        @keyframes slideInLeft { from{opacity:0;transform:translateX(-20px)} to{opacity:1;transform:translateX(0)} }
        @keyframes pulse    { 0%,100%{opacity:1} 50%{opacity:0.7} }
        @keyframes spin     { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
        @keyframes shimmer  { 0%{background-position:-200% 0} 100%{background-position:200% 0} }
        .eco-card { animation: fadeInUp 0.35s ease both; }
        .eco-card:nth-child(1){animation-delay:0s}
        .eco-card:nth-child(2){animation-delay:.05s}
        .eco-card:nth-child(3){animation-delay:.1s}
        .eco-card:nth-child(4){animation-delay:.15s}
        .eco-card:nth-child(5){animation-delay:.2s}
        .eco-card:nth-child(6){animation-delay:.25s}
        .eco-pop { animation: pop 0.4s cubic-bezier(.17,.67,.35,1.2) both; }
        .eco-fadein { animation: fadeIn 0.4s ease both; }
        .eco-slide { animation: slideInLeft 0.3s ease both; }
        .eco-tab-btn { transition: transform 0.15s ease, background 0.2s; }
        .eco-tab-btn:active { transform: scale(0.88); }
        .eco-btn { transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.15s; }
        .eco-btn:hover { filter: brightness(1.06); }
        .eco-btn:active { transform: scale(0.96); }
        .eco-quick-card { transition: transform 0.15s ease, box-shadow 0.15s ease; }
        .eco-quick-card:hover { transform: translateY(-2px); box-shadow: 0 6px 18px rgba(0,0,0,0.1); }
        .eco-quick-card:active { transform: scale(0.96); }
        .eco-news-card { transition: transform 0.15s ease; animation: fadeInUp 0.3s ease both; }
        .eco-news-card:active { transform: scale(0.97); }
        .eco-shimmer { background: linear-gradient(90deg,var(--eco-soft) 25%,var(--eco-border) 50%,var(--eco-soft) 75%); background-size:200% 100%; animation: shimmer 1.4s infinite; border-radius:10px; }
        .eco-header { animation: fadeIn 0.5s ease; }
        .eco-result { animation: pop 0.45s cubic-bezier(.17,.67,.35,1.2) both; }
        .eco-lb-row { animation: slideInLeft 0.3s ease both; }
        .eco-lb-row:nth-child(1){animation-delay:0s}
        .eco-lb-row:nth-child(2){animation-delay:.04s}
        .eco-lb-row:nth-child(3){animation-delay:.08s}
        .eco-lb-row:nth-child(4){animation-delay:.12s}
        .eco-lb-row:nth-child(5){animation-delay:.16s}
        .eco-lb-row:nth-child(n+6){animation-delay:.2s}
        .eco-msg { animation: fadeInUp 0.25s ease both; }
        @keyframes historyHit { 0%,100%{transform:scale(1)} 50%{transform:scale(1.025)} }
        .eco-history-hit { animation: historyHit 0.9s ease-in-out 3; }
      `}</style>

      {/* SPECTATOR MODAL */}
      {spectatorTarget && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 1000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <div style={{ background: C.white, borderRadius: "20px 20px 0 0", padding: 20, width: "100%", maxWidth: 480, maxHeight: "80vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0, color: C.greenText }}>👁️ Spectating: {spectatorTarget.name}</h3>
                <p style={{ margin: "2px 0 0", fontSize: 12, color: C.gray }}>Read-only view</p>
              </div>
              <button onClick={() => setSpectatorTarget(null)} style={{ background: "var(--eco-tint-red)", border: "none", borderRadius: 10, padding: "6px 14px", color: "var(--eco-red-text)", fontWeight: 700, cursor: "pointer" }}>✕</button>
            </div>
            <div style={{ background: `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, borderRadius: 14, padding: 16, color: "white", marginBottom: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: 11, opacity: 0.8 }}>Level</div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{spectatorTarget.rankOverride || getLevel(spectatorTarget.pts)}</div>
                  {spectatorTarget.role && <div style={{ fontSize: 11, opacity: 0.8, marginTop: 2 }}>🎭 {spectatorTarget.role}</div>}
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 11, opacity: 0.8 }}>Points</div>
                  <div style={{ fontWeight: 800, fontSize: 24 }}>⭐ {spectatorTarget.pts}</div>
                  <div style={{ fontSize: 12, opacity: 0.85 }}>📦 {spectatorTarget.history.length} scanned</div>
                </div>
              </div>
            </div>
            <div style={{ background: "var(--eco-tint-orange)", borderRadius: 12, padding: 12, marginBottom: 14, fontSize: 12, color: "var(--eco-orange-text)" }}>
              <strong>Admin quick commands:</strong><br />
              /setpoints {spectatorTarget.name} [n] · /setscanned {spectatorTarget.name} [n] · /dm {spectatorTarget.name} [msg]
            </div>
            <p style={{ fontWeight: 700, color: C.dark, margin: "0 0 8px", fontSize: 13 }}>Recent Items</p>
            {spectatorTarget.history.length === 0
              ? <p style={{ color: C.gray, fontSize: 13 }}>No items scanned yet.</p>
              : spectatorTarget.history.slice(0, 10).map((h, i) => (
                <div key={i} style={{ background: C.lightGreen, borderRadius: 10, padding: "8px 12px", marginBottom: 6, display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 13, color: C.dark, textTransform: "capitalize" }}>{h.emoji} {h.item}</span>
                  <span style={{ fontSize: 12, color: C.greenText, fontWeight: 700 }}>+{h.points}</span>
                </div>
              ))
            }
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className="eco-header" style={{ background: `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, padding: "16px 16px 24px", color: "white" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <p style={{ margin: 0, fontSize: 13, opacity: 0.85 }}>Welcome back, <strong>{username}</strong> {isAdmin ? "👑" : "👋"}</p>
            <h2 style={{ margin: "2px 0 0", fontSize: 20, fontWeight: 800 }}>EcoSchool AI</h2>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={toggleTheme} aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"} title={isDark ? "Light mode" : "Dark mode"}
              style={{ background: "rgba(255,255,255,0.2)", border: "none", borderRadius: 20, padding: "6px 10px", color: "white", cursor: "pointer", fontSize: 14 }}>{isDark ? "☀️" : "🌙"}</button>
            <button onClick={logout} style={{ background: "rgba(255,255,255,0.2)", border: "none", borderRadius: 20, padding: "6px 12px", color: "white", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Logout</button>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ background: "rgba(255,255,255,0.2)", borderRadius: 20, padding: "3px 12px", fontSize: 12, fontWeight: 600 }}>{levelName}</div>
          {isAdmin && <div style={{ background: "#e65100", borderRadius: 20, padding: "3px 12px", fontSize: 12, fontWeight: 700 }}>👑 Admin</div>}
          {roles[username] && <div style={{ background: "#6a1b9a", borderRadius: 20, padding: "3px 12px", fontSize: 12, fontWeight: 600 }}>🎭 {roles[username]}</div>}
          {badges.map((b) => <div key={b} style={{ background: "#f9a825", color: "#3e2723", borderRadius: 20, padding: "3px 12px", fontSize: 12, fontWeight: 700 }}>🏅 {b}</div>)}
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          {[{ label: "Points", value: `⭐ ${points}` }, { label: "Streak", value: `${streak}d 🔥` }, { label: "Scanned", value: `♻️ ${history.length}` }].map((s) => (
            <div key={s.label} style={{ flex: 1, background: "rgba(255,255,255,0.18)", borderRadius: 12, padding: "8px 4px", textAlign: "center" }}>
              <div style={{ fontWeight: 800, fontSize: 16 }}>{s.value}</div>
              <div style={{ fontSize: 10, opacity: 0.85 }}>{s.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div key={tab} style={{ padding: "16px 12px", animation: "fadeInUp 0.3s ease" }}>

        {/* HOME */}
        {tab === "home" && (
          <div>
            {appReward && PLATFORM === "web" && (appReward.unlocked ? (
              <div className="eco-pop" style={{ background: "var(--eco-tint-yellow)", border: "1.5px solid #ffe082", borderRadius: 14, padding: 14, marginBottom: 14 }}>
                <div style={{ fontWeight: 800, color: C.dark, fontSize: 15 }}>{appReward.claimed ? "✅ Website reward claimed" : "🎁 Website reward unlocked!"}</div>
                {!appReward.claimed && <>
                  <div style={{ fontSize: 13, color: "var(--eco-text-2)", margin: "6px 0 8px" }}>
                    You earned {appReward.laptopGoal.toLocaleString("en-IN")} points on the website. Your code:
                  </div>
                  <div style={{ fontFamily: "monospace", fontSize: 22, fontWeight: 800, letterSpacing: 2, color: C.greenText, background: C.white, borderRadius: 10, padding: "8px 12px", textAlign: "center" }}>{appReward.code}</div>
                  <div style={{ fontSize: 13, color: "var(--eco-text-2)", margin: "8px 0 10px" }}>
                    Open the EcoSchool AI app on your phone with the same username to see the full code and claim <strong>{appReward.reward}</strong>. Points on the website are paused; keep scanning in the app.
                  </div>
                  <a href={appReward.appUrl || PLAY_STORE_URL} target="_blank" rel="noopener noreferrer"
                    style={{ display: "block", textAlign: "center", background: C.darkGreen, color: "white", borderRadius: 10, padding: 10, fontWeight: 700, textDecoration: "none" }}>📲 Get it on Google Play</a>
                </>}
              </div>
            ) : (
              <div style={{ background: C.white, borderRadius: 12, padding: "10px 12px", marginBottom: 14, fontSize: 12, color: C.gray }}>
                💻 Website photo points: <strong style={{ color: C.dark }}>{appReward.laptopPoints}/{appReward.laptopGoal.toLocaleString("en-IN")}</strong>. Reach {appReward.laptopGoal.toLocaleString("en-IN")} to unlock {appReward.reward} in the app.
                <div style={{ height: 6, background: "var(--eco-soft)", borderRadius: 3, marginTop: 6 }}>
                  <div style={{ width: `${Math.min(100, (appReward.laptopPoints / appReward.laptopGoal) * 100)}%`, height: "100%", background: C.green, borderRadius: 3 }} />
                </div>
              </div>
            ))}
            {appReward?.unlocked && PLATFORM !== "web" && !appReward.claimed && (
              <div className="eco-pop" style={{ background: "var(--eco-tint-yellow)", border: "1.5px solid #ffe082", borderRadius: 14, padding: 14, marginBottom: 14 }}>
                <div style={{ fontWeight: 800, color: C.dark, fontSize: 15 }}>🎁 Your website reward is here!</div>
                <div style={{ fontFamily: "monospace", fontSize: 22, fontWeight: 800, letterSpacing: 2, color: C.greenText, background: C.white, borderRadius: 10, padding: "8px 12px", textAlign: "center", margin: "8px 0" }}>{appReward.code}</div>
                <button onClick={claimReward} className="eco-btn" style={{ width: "100%", padding: 12, background: C.darkGreen, color: "white", border: "none", borderRadius: 10, fontWeight: 700, cursor: "pointer" }}>Claim {appReward.reward}</button>
              </div>
            )}
            {claimMsg && <div className="eco-pop" style={{ background: C.lightGreen, color: C.greenText, borderRadius: 12, padding: "10px 12px", marginBottom: 14, fontWeight: 700, fontSize: 13 }}>{claimMsg}</div>}
            <h3 style={{ color: C.dark, marginTop: 0, marginBottom: 10, fontSize: 15 }}>Quick Actions</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              {[
                { icon: "♻️", label: "Scan Item",       color: "var(--eco-tint-green-2)", border: "#a5d6a7", action: () => setTab("scan") },
                { icon: "📊", label: "My History",       color: "var(--eco-tint-blue)", border: "#90caf9", action: () => setTab("history") },
                { icon: "🏆", label: "Leaderboard",      color: "var(--eco-tint-yellow)", border: "#ffe082", action: () => setTab("leaderboard") },
                { icon: "💬", label: "Community Chat",   color: "var(--eco-tint-pink)", border: "#f48fb1", action: () => setTab("chat") },
                { icon: "⭐", label: "Give Feedback",    color: "var(--eco-tint-orange)", border: "#ffcc80", action: () => setTab("feedback") },
                { icon: "❓", label: "Help & Support",   color: "var(--eco-tint-indigo)", border: "#ce93d8", action: () => setTab("support") },
              ].map((item) => (
                <div key={item.label} onClick={item.action} className="eco-card eco-quick-card"
                  style={{ background: item.color, borderRadius: 14, padding: "16px 10px", textAlign: "center", cursor: "pointer", border: `1.5px solid ${item.border}` }}>
                  <div style={{ fontSize: 28, marginBottom: 6 }}>{item.icon}</div>
                  <div style={{ fontWeight: 700, color: C.dark, fontSize: 13 }}>{item.label}</div>
                </div>
              ))}
            </div>
            <div onClick={rotateTip} style={{ background: C.medGreen, borderRadius: 14, padding: 14, marginTop: 12, cursor: "pointer" }}>
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.8)", marginBottom: 3 }}>💡 Eco Tip — tap for next</div>
              <p style={{ margin: 0, color: "white", fontSize: 14, lineHeight: 1.5 }}>{tips[tipIndex]}</p>
            </div>
            <div style={{ background: notifEnabled ? C.lightGreen : C.white, borderRadius: 14, padding: 12, marginTop: 10, display: "flex", alignItems: "center", justifyContent: "space-between", border: `1px solid ${notifEnabled ? "#a5d6a7" : "var(--eco-border)"}` }}>
              <div>
                <div style={{ fontWeight: 700, color: C.greenText, fontSize: 14 }}>🔔 Daily Reminders</div>
                <div style={{ fontSize: 12, color: C.gray }}>{notifEnabled ? "✅ You're all set!" : "Get reminded to recycle daily"}</div>
              </div>
              <button onClick={enableNotifications} disabled={notifEnabled}
                style={{ padding: "7px 12px", background: notifEnabled ? "#ccc" : C.darkGreen, color: "white", border: "none", borderRadius: 10, fontWeight: 700, cursor: notifEnabled ? "default" : "pointer", fontSize: 12 }}>
                {notifEnabled ? "ON ✅" : "Enable"}
              </button>
            </div>
            {/* ECO NEWS */}
            <h3 style={{ color: C.dark, marginTop: 16, marginBottom: 8, fontSize: 15 }}>🌍 Eco News</h3>
            {newsLoading ? (
              <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 6 }}>
                {[1,2,3].map((k) => <div key={k} className="eco-shimmer" style={{ minWidth: 220, height: 90 }} />)}
              </div>
            ) : news.length === 0 ? (
              <p style={{ color: C.gray, fontSize: 13 }}>No news available right now.</p>
            ) : (
              <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 6, scrollbarWidth: "none" }}>
                {news.map((n, i) => (
                  <a key={i} href={n.link} target="_blank" rel="noopener noreferrer" className="eco-news-card"
                    style={{ minWidth: 220, maxWidth: 240, background: C.white, borderRadius: 14, padding: 12, boxShadow: "0 2px 8px rgba(0,0,0,0.07)", textDecoration: "none", display: "block", animationDelay: `${i * 0.06}s`, border: "1.5px solid var(--eco-tint-green-2)", flexShrink: 0 }}>
                    <div style={{ fontSize: 10, color: C.greenText, fontWeight: 700, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>{n.source}</div>
                    <div style={{ fontWeight: 700, color: C.dark, fontSize: 13, lineHeight: 1.4, marginBottom: 4, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{n.title}</div>
                    <div style={{ fontSize: 11, color: C.gray }}>{n.date ? new Date(n.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : ""}</div>
                  </a>
                ))}
              </div>
            )}
            <h3 style={{ color: C.dark, marginTop: 16, marginBottom: 8, fontSize: 15 }}>🏅 All Ranks</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
              {RANKS.map((r) => (
                <div key={r.name} style={{ background: C.white, borderRadius: 10, padding: "8px 12px", display: "flex", justifyContent: "space-between", alignItems: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.05)", border: levelName === r.name ? `1.5px solid ${C.green}` : "1.5px solid transparent" }}>
                  <span style={{ fontSize: 12, fontWeight: levelName === r.name ? 800 : 600, color: levelName === r.name ? C.greenText : C.dark }}>{r.name}</span>
                  <span style={{ fontSize: 10, color: C.gray }}>{r.min}+</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SCAN */}
        {tab === "scan" && (
          <div>
            <h3 style={{ color: C.dark, marginTop: 0, marginBottom: 4 }}>♻️ Scan Item</h3>
            <p style={{ color: C.gray, fontSize: 13, marginTop: 0, marginBottom: 12 }}>Classify waste <strong>or</strong> find companies that recycle it</p>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
              <label className="eco-btn" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 14, background: "var(--eco-tint-blue)", border: "2px solid #90caf9", borderRadius: 14, fontSize: 14, fontWeight: 700, cursor: "pointer", color: "var(--eco-blue-text)" }}>
                📷 Camera
                <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => e.target.files[0] && analyzeImage(e.target.files[0], true)} />
              </label>
              <label className="eco-btn" style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 14, background: "var(--eco-tint-purple)", border: "2px solid #ce93d8", borderRadius: 14, fontSize: 14, fontWeight: 700, cursor: "pointer", color: "var(--eco-purple-text)" }}>
                🖼️ Gallery
                <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => e.target.files[0] && analyzeImage(e.target.files[0])} />
              </label>
            </div>
            {preview && <div style={{ marginBottom: 12, borderRadius: 12, overflow: "hidden" }}><img src={preview} alt="preview" style={{ width: "100%", maxHeight: 200, objectFit: "cover" }} /></div>}

            <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "8px 0", color: C.gray, fontSize: 12 }}>
              <div style={{ flex: 1, height: 1, background: "var(--eco-border)" }} />or type item name<div style={{ flex: 1, height: 1, background: "var(--eco-border)" }} />
            </div>

            <div style={{ background: C.white, borderRadius: 14, padding: 14, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <input value={waste} onChange={(e) => setWaste(e.target.value)} onKeyDown={(e) => e.key === "Enter" && analyzeWaste()}
                  placeholder="e.g. tyre, phone, marigold, plastic bottle..."
                  style={{ flex: 1, padding: 12, fontSize: 14, borderRadius: 10, border: "1.5px solid var(--eco-border)", outline: "none", boxSizing: "border-box" }} />
                <button onClick={startVoice} title="Voice input"
                  style={{ padding: "0 14px", background: listening ? "#e53935" : "var(--eco-tint-purple)", border: "1.5px solid #ce93d8", borderRadius: 10, fontSize: 20, cursor: "pointer", transition: "background 0.2s", animation: listening ? "pulse 0.8s infinite" : "none" }}>
                  🎤
                </button>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={analyzeWaste} disabled={loading || recyclerLoading}
                  style={{ flex: 1, padding: 12, background: loading && scanMode === "waste" ? "#bbb" : `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, color: "white", border: "none", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  {loading && scanMode === "waste" ? "⏳ Thinking..." : "🗑️ Classify Waste"}
                </button>
                <button onClick={findRecyclers} disabled={loading || recyclerLoading}
                  style={{ flex: 1, padding: 12, background: recyclerLoading ? "#bbb" : "linear-gradient(135deg, #1565c0, #1e88e5)", color: "white", border: "none", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
                  {recyclerLoading ? "⏳ Searching..." : "🏭 Find Companies"}
                </button>
              </div>
            </div>

            {result && result.category !== "Error" && scanMode === "waste" && (
              <div className="eco-result" style={{ background: categoryColors[result.category] || C.green, borderRadius: 16, padding: 20, marginTop: 14, color: "white", boxShadow: "0 6px 20px rgba(0,0,0,0.18)" }}>
                <div style={{ fontSize: 52, textAlign: "center", marginBottom: 6 }}>{result.emoji}</div>
                <h2 style={{ margin: "0 0 4px", textAlign: "center", fontSize: 22 }}>{result.category}</h2>
                {result.item && <p style={{ textAlign: "center", margin: "0 0 8px", opacity: 0.9, fontSize: 13 }}>Identified: <strong>{result.item}</strong></p>}
                {result.points > 0
                  ? <div style={{ background: "rgba(255,255,255,0.25)", borderRadius: 20, padding: "5px 16px", textAlign: "center", marginBottom: 10, fontWeight: 700 }}>+{result.points} points! 🎉</div>
                  : <div style={{ background: "rgba(0,0,0,0.18)", borderRadius: 12, padding: "6px 12px", textAlign: "center", marginBottom: 10, fontWeight: 600, fontSize: 13 }}>{result.pointsMessage || "No points this time"}</div>}
                {result.points > 0 && result.pointsMessage && <div style={{ background: "rgba(0,0,0,0.18)", borderRadius: 12, padding: "6px 12px", marginBottom: 10, fontWeight: 600, fontSize: 13 }}>{result.pointsMessage}</div>}
                <div style={{ background: "rgba(0,0,0,0.15)", borderRadius: 10, padding: 10 }}>
                  <p style={{ margin: 0, fontSize: 13 }}>💡 {result.tip}</p>
                </div>
                {categorySdgs[result.category] && (
                  <div style={{ marginTop: 10 }}>
                    <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, opacity: 0.9 }}>🌍 Supports UN Sustainable Development Goals:</p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {categorySdgs[result.category].map((n) => (
                        <span key={n} style={{ background: SDGS[n].color, border: "2px solid rgba(255,255,255,0.85)", borderRadius: 8, padding: "4px 10px", fontSize: 12, fontWeight: 700, color: "white" }}>
                          SDG {n} · {SDGS[n].name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            {result && result.category === "Error" && (
              <div style={{ background: "var(--eco-tint-red)", borderRadius: 14, padding: 14, marginTop: 12, textAlign: "center" }}>
                <p style={{ color: "var(--eco-red-text)", margin: 0, fontWeight: 600 }}>❓ Could not classify. Try again!</p>
              </div>
            )}

            {recyclerResult && !recyclerResult.error && (
              <div style={{ background: "var(--eco-tint-blue)", borderRadius: 16, padding: 16, marginTop: 14 }}>
                <h3 style={{ margin: "0 0 10px", color: "var(--eco-blue-text)", fontSize: 16 }}>
                  🏭 Who recycles <span style={{ textTransform: "capitalize" }}>{recyclerResult.item}</span>?
                </h3>
                {recyclerResult.usages?.length > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--eco-text-2)", fontWeight: 600 }}>♻️ Can be turned into:</p>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {recyclerResult.usages.map((u, i) => (
                        <span key={i} style={{ background: "var(--eco-tint-blue-strong)", color: "var(--eco-blue-text)", borderRadius: 20, padding: "3px 10px", fontSize: 12, fontWeight: 600 }}>{u}</span>
                      ))}
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {recyclerResult.companies?.map((c, i) => (
                    <div key={i} style={{ background: C.white, borderRadius: 12, padding: "12px 14px", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
                      <div style={{ fontWeight: 700, color: "var(--eco-blue-text)", fontSize: 14 }}>🏢 {c.name}</div>
                      <div style={{ fontSize: 12, color: "var(--eco-text-2)", marginTop: 2 }}>{c.type}</div>
                      {c.note && <div style={{ fontSize: 12, color: "var(--eco-text-2)", marginTop: 3 }}>📌 {c.note}</div>}
                    </div>
                  ))}
                </div>
                {recyclerResult.tip && (
                  <div style={{ background: "var(--eco-tint-orange)", borderRadius: 10, padding: 10, marginTop: 10 }}>
                    <p style={{ margin: 0, fontSize: 13, color: "var(--eco-orange-text)" }}>💡 {recyclerResult.tip}</p>
                  </div>
                )}
              </div>
            )}
            {recyclerResult?.error && (
              <div style={{ background: "var(--eco-tint-red)", borderRadius: 14, padding: 14, marginTop: 12, textAlign: "center" }}>
                <p style={{ color: "var(--eco-red-text)", margin: 0, fontWeight: 600 }}>❓ Could not find companies. Try again!</p>
              </div>
            )}
          </div>
        )}

        {/* HISTORY */}
        {tab === "history" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ color: C.dark, margin: 0 }}>📊 My History</h3>
              {history.length > 0 && <span style={{ fontSize: 12, color: C.gray }}>{history.length} items</span>}
            </div>
            {historyHighlight && (
              <div className="eco-pop" style={{ background: "var(--eco-tint-orange)", border: "1.5px solid #ffcc80", color: "var(--eco-orange-text)", borderRadius: 12, padding: "10px 12px", marginBottom: 10, fontSize: 13, fontWeight: 600, lineHeight: 1.4 }}>
                🔁 {historyHighlight.message}
              </div>
            )}
            {history.length === 0 ? (
              <div style={{ textAlign: "center", padding: "40px 20px", color: C.gray }}>
                <div style={{ fontSize: 52, marginBottom: 12 }}>📭</div>
                <p style={{ fontWeight: 600 }}>Nothing scanned yet!</p>
                <button onClick={() => setTab("scan")} style={{ marginTop: 12, padding: "10px 20px", background: C.darkGreen, color: "white", border: "none", borderRadius: 10, fontWeight: 700, cursor: "pointer" }}>♻️ Start Scanning</button>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                {history.map((h, i) => {
                  const isHit = historyHighlight && h.at === historyHighlight.at;
                  return (
                  <div key={h.at || i} ref={isHit ? highlightRef : null} className={isHit ? "eco-history-hit" : undefined}
                    style={{ background: C.white, borderRadius: 12, padding: "11px 13px", display: "flex", alignItems: "center", justifyContent: "space-between", boxShadow: "0 1px 4px rgba(0,0,0,0.05)", border: isHit ? `2px solid ${C.green}` : "2px solid transparent" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div style={{ width: 42, height: 42, borderRadius: 10, background: `${categoryColors[h.category]}22`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>{h.emoji}</div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13, color: C.dark, textTransform: "capitalize" }}>{h.item}</div>
                        <div style={{ fontSize: 11, color: C.gray }}>{h.category} · {h.at ? formatWhen(h.at) : h.time}</div>
                        {isHit && <div style={{ fontSize: 11, fontWeight: 700, color: C.greenText, marginTop: 2 }}>↑ Scanned before</div>}
                      </div>
                    </div>
                    <div style={{ background: C.lightGreen, color: C.greenText, fontWeight: 800, borderRadius: 20, padding: "3px 10px", fontSize: 12 }}>+{h.points}</div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* CHAT */}
        {tab === "chat" && (
          <div style={{ display: "flex", flexDirection: "column", height: "calc(100dvh - 220px)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ color: C.dark, margin: 0 }}>💬 Community Chat</h3>
              {isAdmin && <div style={{ fontSize: 11, background: "#e65100", color: "white", borderRadius: 10, padding: "3px 8px", fontWeight: 700 }}>👑 Admin Mode</div>}
            </div>
            {isAdmin && (
              <div style={{ background: "var(--eco-tint-orange)", borderRadius: 10, padding: 8, marginBottom: 10, fontSize: 10, color: "var(--eco-orange-text)", lineHeight: 1.6 }}>
                /ban /unban /role /rank /kick /clear /announce /spectate [u] /setpoints [u] [n] /setscanned [u] [n] /dm [u] [msg]
              </div>
            )}
            <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, paddingRight: 4 }}>
              {messages.length === 0 && (
                <div style={{ textAlign: "center", padding: 30, color: C.gray }}>
                  <div style={{ fontSize: 40 }}>💬</div>
                  <p>No messages yet. Say hello!</p>
                </div>
              )}
              {messages.map((m) => (
                <div key={m.id} className="eco-msg" style={{ display: "flex", flexDirection: "column", alignItems: m.system ? "center" : m.user === username ? "flex-end" : "flex-start" }}>
                  {m.system ? (
                    <div style={{ background: "var(--eco-soft)", borderRadius: 10, padding: "6px 12px", fontSize: 12, color: C.gray, maxWidth: "90%", textAlign: "center" }}>{m.text}</div>
                  ) : (
                    <div style={{ maxWidth: "75%" }}>
                      <div style={{ fontSize: 11, color: C.gray, marginBottom: 3, display: "flex", flexWrap: "wrap", gap: 4, justifyContent: m.user === username ? "flex-end" : "flex-start", alignItems: "center" }}>
                        {m.isAdmin && <span style={{ background: "#e65100", color: "white", borderRadius: 6, padding: "1px 5px", fontWeight: 700, fontSize: 10 }}>👑</span>}
                        <span style={{ fontWeight: 700, color: C.dark }}>{m.user}</span>
                        {m.level && <span style={{ background: "var(--eco-tint-green-2)", color: C.greenText, borderRadius: 6, padding: "1px 5px", fontWeight: 600, fontSize: 10 }}>{m.level}</span>}
                        {m.role && <span style={{ background: "var(--eco-tint-indigo)", color: "var(--eco-purple-text)", borderRadius: 6, padding: "1px 5px", fontWeight: 600, fontSize: 10 }}>🎭 {m.role}</span>}
                        <span>{m.time}</span>
                      </div>
                      <div style={{ background: m.user === username ? C.darkGreen : C.white, color: m.user === username ? "white" : C.dark, borderRadius: m.user === username ? "14px 14px 4px 14px" : "14px 14px 14px 4px", padding: "10px 14px", fontSize: 14, boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
                        {m.text}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendMessage()}
                placeholder={isAdmin ? "Type message or /command..." : "Type a message..."}
                style={{ flex: 1, padding: "12px 14px", fontSize: 14, borderRadius: 12, border: "1.5px solid var(--eco-border)", outline: "none" }} />
              <button onClick={sendMessage} style={{ padding: "0 16px", background: C.darkGreen, color: "white", border: "none", borderRadius: 12, fontSize: 20, cursor: "pointer" }}>➤</button>
            </div>
          </div>
        )}

        {/* LEADERBOARD */}
        {tab === "leaderboard" && (() => {
          const board = getLeaderboard();
          const medals = ["🥇", "🥈", "🥉"];
          const myRank = board.findIndex((u) => u.name === username) + 1;
          return (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <h3 style={{ color: C.dark, margin: 0 }}>🏆 Leaderboard</h3>
                <span style={{ fontSize: 12, color: C.gray }}>{board.length} players</span>
              </div>
              {myRank > 0 && (
                <div style={{ background: `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, borderRadius: 14, padding: "12px 16px", marginBottom: 14, color: "white", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div><div style={{ fontSize: 12, opacity: 0.85 }}>Your rank</div><div style={{ fontWeight: 800, fontSize: 22 }}>#{myRank}</div></div>
                  <div style={{ textAlign: "right" }}><div style={{ fontSize: 12, opacity: 0.85 }}>Your points</div><div style={{ fontWeight: 800, fontSize: 22 }}>⭐ {points}</div></div>
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {board.map((u, i) => {
                  const isMe = u.name === username;
                  const isTop3 = i < 3;
                  const canSpectate = isAdmin && !u.isFake && !u.isAdmin;
                  return (
                    <div key={u.name} className="eco-lb-row" onClick={() => canSpectate && enterSpectator(u.name)}
                      style={{ background: isMe ? "var(--eco-tint-green-2)" : C.white, borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "center", gap: 12, border: isMe ? `2px solid ${C.green}` : "2px solid transparent", boxShadow: "0 2px 8px rgba(0,0,0,0.06)", cursor: canSpectate ? "pointer" : "default" }}>
                      <div style={{ width: 36, textAlign: "center", fontSize: isTop3 ? 24 : 16, fontWeight: 800, color: isTop3 ? undefined : C.gray }}>
                        {isTop3 ? medals[i] : `#${i + 1}`}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ fontWeight: 700, fontSize: 14, color: C.dark }}>{u.name}{isMe && " (You)"}</span>
                          {u.isAdmin && <span style={{ fontSize: 10, background: "#e65100", color: "white", borderRadius: 6, padding: "1px 6px", fontWeight: 700 }}>👑 Admin</span>}

                          {u.role && <span style={{ fontSize: 10, background: "#6a1b9a", color: "white", borderRadius: 6, padding: "1px 6px", fontWeight: 700 }}>{u.role}</span>}
                        </div>
                        <div style={{ fontSize: 11, color: C.gray, marginTop: 2 }}>{u.scanned} items · {u.level}</div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontWeight: 800, fontSize: 16, color: C.greenText }}>⭐ {u.pts}</div>
                        {canSpectate && <div style={{ fontSize: 10, color: C.gray }}>👁️ view</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* DMs */}
        {tab === "dms" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ color: C.dark, margin: 0 }}>📬 Messages from Admin</h3>
              <span style={{ fontSize: 12, color: C.gray }}>{dms.length} messages</span>
            </div>
            {dms.length === 0 ? (
              <div style={{ textAlign: "center", padding: "40px 20px", color: C.gray }}>
                <div style={{ fontSize: 52 }}>📭</div>
                <p style={{ fontWeight: 600 }}>No messages yet.</p>
                <p style={{ fontSize: 13 }}>Private messages from Admin will appear here.</p>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {[...dms].reverse().map((dm) => (
                  <div key={dm.id} style={{ background: C.white, borderRadius: 14, padding: 14, boxShadow: "0 2px 8px rgba(0,0,0,0.06)", border: `1.5px solid ${C.lightGreen}` }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                      <span style={{ background: "#e65100", color: "white", fontSize: 11, fontWeight: 700, borderRadius: 8, padding: "2px 8px" }}>👑 {dm.from}</span>
                      <span style={{ fontSize: 11, color: C.gray }}>{dm.time}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: 14, color: C.dark, lineHeight: 1.5 }}>{dm.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* FEEDBACK */}
        {tab === "feedback" && (
          <div>
            <h3 style={{ color: C.dark, marginTop: 0, marginBottom: 4 }}>⭐ Feedback</h3>
            <p style={{ color: C.gray, fontSize: 13, marginTop: 0, marginBottom: 14 }}>Help us improve EcoSchool AI!</p>
            {feedbackSubmitted && (
              <div style={{ background: "var(--eco-tint-green-2)", border: "1.5px solid #a5d6a7", borderRadius: 12, padding: 14, marginBottom: 14, textAlign: "center" }}>
                <div style={{ fontSize: 28 }}>🎉</div>
                <p style={{ margin: "6px 0 0", fontWeight: 700, color: C.greenText }}>Thank you! Feedback sent.</p>
              </div>
            )}
            <div style={{ background: C.white, borderRadius: 16, padding: 16, boxShadow: "0 2px 10px rgba(0,0,0,0.07)", marginBottom: 16 }}>
              <p style={{ fontWeight: 700, color: C.dark, margin: "0 0 10px", fontSize: 14 }}>Rate your experience</p>
              <div style={{ display: "flex", gap: 10, justifyContent: "center", marginBottom: 12 }}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <span key={star} onClick={() => setFeedbackRating(star)}
                    onMouseEnter={() => setFeedbackHover(star)} onMouseLeave={() => setFeedbackHover(0)}
                    style={{ fontSize: 36, cursor: "pointer", transition: "transform 0.1s", transform: (feedbackHover || feedbackRating) >= star ? "scale(1.2)" : "scale(1)", filter: (feedbackHover || feedbackRating) >= star ? "none" : "grayscale(1)" }}>⭐</span>
                ))}
              </div>
              {feedbackRating > 0 && (
                <p style={{ textAlign: "center", fontSize: 13, color: C.greenText, fontWeight: 600, margin: "0 0 12px" }}>
                  {["", "Poor 😞", "Fair 😐", "Good 🙂", "Great 😄", "Excellent 🤩"][feedbackRating]}
                </p>
              )}
              <p style={{ fontWeight: 700, color: C.dark, margin: "0 0 8px", fontSize: 13 }}>Category</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginBottom: 14 }}>
                {["General", "Scanning", "Leaderboard", "Chat", "Performance", "Bug Report"].map((cat) => (
                  <button key={cat} onClick={() => setFeedbackCategory(cat)}
                    style={{ padding: "6px 12px", borderRadius: 20, border: "1.5px solid", borderColor: feedbackCategory === cat ? C.darkGreen : "var(--eco-border)", background: feedbackCategory === cat ? C.darkGreen : C.white, color: feedbackCategory === cat ? "white" : C.gray, fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
                    {cat}
                  </button>
                ))}
              </div>
              <p style={{ fontWeight: 700, color: C.dark, margin: "0 0 8px", fontSize: 13 }}>Comments (optional)</p>
              <textarea value={feedbackText} onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="Tell us what you think..." rows={3}
                style={{ width: "100%", padding: 12, fontSize: 14, borderRadius: 10, border: "1.5px solid var(--eco-border)", outline: "none", boxSizing: "border-box", resize: "none", fontFamily: "inherit", marginBottom: 12 }} />
              <button onClick={submitFeedback}
                style={{ width: "100%", padding: 13, background: `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, color: "white", border: "none", borderRadius: 10, fontSize: 15, fontWeight: 700, cursor: "pointer" }}>
                Submit Feedback ⭐
              </button>
            </div>
            {(isAdmin ? allFeedbacks : allFeedbacks.filter((f) => f.user === username)).length > 0 && (
              <div>
                <h4 style={{ color: C.dark, margin: "0 0 10px", fontSize: 14 }}>
                  {isAdmin ? `📋 All Feedback (${allFeedbacks.length})` : "📋 Your Past Feedback"}
                </h4>
                {(isAdmin ? allFeedbacks : allFeedbacks.filter((f) => f.user === username)).map((f) => (
                  <div key={f.id} style={{ background: C.white, borderRadius: 12, padding: 12, marginBottom: 8, boxShadow: "0 1px 4px rgba(0,0,0,0.05)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ fontWeight: 700, fontSize: 13, color: C.dark }}>{f.user}</span>
                        <span style={{ fontSize: 10, background: C.lightGreen, color: C.greenText, borderRadius: 8, padding: "1px 7px", fontWeight: 600 }}>{f.category}</span>
                      </div>
                      <span style={{ fontSize: 11, color: C.gray }}>{f.time}</span>
                    </div>
                    <div style={{ fontSize: 16, marginBottom: 4 }}>{"⭐".repeat(f.rating)}</div>
                    {f.text && <p style={{ margin: 0, fontSize: 13, color: C.gray, lineHeight: 1.4 }}>{f.text}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* HELP */}
        {tab === "support" && (() => {
          const faqs = [
            { q: "How do I earn points?", a: "Scan items in the Scan tab. Hazardous/Medical = 25 pts, E-Waste = 20 pts, Wet Waste = 15 pts, Recyclable = 10 pts, Dry Waste = 8 pts." },
            { q: "How do 10 ranks work?", a: "Seedling (0) → Sprout (50) → Sapling (150) → Forest Guard (300) → Recycler (500) → Eco Warrior (750) → Eco Scientist (1000) → Eco Champion (1500) → Eco Legend (2500) → Eco God (5000)." },
            { q: "What is my password for?", a: "Your password protects your account. You set it on first sign-up." },
            { q: "What are bot accounts?", a: "The leaderboard has 🤖 Bot accounts to fill it up. They are not real players." },
            { q: "How does Find Companies work?", a: "Type any item (tyre, phone, flowers...) then tap 🏭 Find Companies to see who recycles it in India." },
            { q: "How does the AI scan work?", a: "Type item name or upload a photo. AI classifies it and awards points." },
            { q: "What are DMs?", a: "Admin can send you private messages. Check the 📬 DMs tab." },
            { q: "How does Community Chat work?", a: "Chat with all users. Admins can use /ban, /announce, /spectate, /dm and more." },
          ];
          return (
            <div>
              <h3 style={{ color: C.dark, marginTop: 0, marginBottom: 4 }}>❓ Help & Support</h3>
              <p style={{ color: C.gray, fontSize: 13, marginTop: 0, marginBottom: 14 }}>Everything you need to know</p>
              <div style={{ background: `linear-gradient(135deg, ${C.darkGreen}, ${C.green})`, borderRadius: 16, padding: 16, marginBottom: 16, color: "white" }}>
                <p style={{ margin: "0 0 10px", fontWeight: 700, fontSize: 15 }}>🚀 Quick Start</p>
                {["Enter username → set password → you're in!", "Scan → type item or upload photo → AI classifies it", "Or tap 🏭 Find Companies to find recyclers near you", "Earn points → level through 10 ranks!"].map((s, i) => (
                  <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 8 }}>
                    <div style={{ width: 22, height: 22, borderRadius: "50%", background: "rgba(255,255,255,0.25)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 800, flexShrink: 0 }}>{i + 1}</div>
                    <p style={{ margin: 0, fontSize: 13 }}>{s}</p>
                  </div>
                ))}
              </div>
              <p style={{ fontWeight: 700, color: C.dark, fontSize: 14, margin: "0 0 10px" }}>💬 FAQ</p>
              {faqs.map((faq, i) => (
                <div key={i} onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  style={{ background: C.white, borderRadius: 12, padding: 14, marginBottom: 8, cursor: "pointer", boxShadow: "0 1px 4px rgba(0,0,0,0.05)", border: openFaq === i ? `1.5px solid ${C.green}` : "1.5px solid transparent" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: C.dark, flex: 1, paddingRight: 8 }}>{faq.q}</span>
                    <span style={{ fontSize: 14, color: C.green }}>{openFaq === i ? "▲" : "▼"}</span>
                  </div>
                  {openFaq === i && <p style={{ margin: "10px 0 0", fontSize: 13, color: C.gray, lineHeight: 1.6 }}>{faq.a}</p>}
                </div>
              ))}
              <div style={{ background: "var(--eco-tint-blue)", borderRadius: 14, padding: 14, marginTop: 6, textAlign: "center" }}>
                <div style={{ fontSize: 28, marginBottom: 6 }}>📧</div>
                <p style={{ margin: "0 0 4px", fontWeight: 700, color: "var(--eco-blue-text)", fontSize: 14 }}>Still need help?</p>
                <p style={{ margin: 0, fontSize: 13, color: "var(--eco-blue-text)" }}>Contact the admin in Community Chat!</p>
              </div>
            </div>
          );
        })()}
      </div>

      {/* BOTTOM NAV */}
      <div style={{ position: "fixed", bottom: 0, left: 0, width: "100%", background: C.white, borderTop: "1px solid var(--eco-border)", boxShadow: "0 -4px 16px rgba(0,0,0,0.08)", overflowX: "auto" }}>
        <div style={{ display: "flex", padding: "8px 0 10px", minWidth: "max-content", width: "100%" }}>
          {(tabOrder || DEFAULT_TABS).map((id) => ({
              home:        { id: "home",        icon: "🏠", label: "Home" },
              scan:        { id: "scan",        icon: "♻️", label: "Scan" },
              history:     { id: "history",     icon: "📊", label: "History" },
              leaderboard: { id: "leaderboard", icon: "🏆", label: "Ranks" },
              chat:        { id: "chat",        icon: "💬", label: "Chat" },
              dms:         { id: "dms",         icon: "📬", label: "DMs", badge: unreadDms > 0 ? unreadDms : null },
              feedback:    { id: "feedback",    icon: "⭐", label: "Feedback" },
              support:     { id: "support",     icon: "❓", label: "Help" },
            }[id])).map((t) => (
            <button key={t.id} className="eco-tab-btn"
              onClick={() => { setTab(t.id); if (t.id === "dms") setDmRead(dms.length); }}
              style={{ flex: "0 0 12.5%", minWidth: 56, background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 2, padding: "4px 0", position: "relative" }}>
              <span style={{ fontSize: 20 }}>{t.icon}</span>
              {t.badge && (
                <div style={{ position: "absolute", top: 0, right: "18%", background: "#e53935", color: "white", borderRadius: "50%", width: 16, height: 16, fontSize: 9, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{t.badge}</div>
              )}
              <span style={{ fontSize: 9, color: tab === t.id ? C.green : C.gray, fontWeight: tab === t.id ? 800 : 400 }}>{t.label}</span>
              {tab === t.id && <div style={{ width: 18, height: 3, borderRadius: 2, background: C.green }} />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
