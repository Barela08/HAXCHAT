// api-src/_secretStore.ts
import crypto2 from "node:crypto";

// api-src/_supabaseAdmin.ts
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// api-src/_limiter.ts
var SlidingWindowLimiter = class {
  constructor(maxRequests, windowMs, maxKeys = 1e4) {
    this.buckets = /* @__PURE__ */ new Map();
    this.lastPruneAt = Date.now();
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }
  consume(key, now = Date.now()) {
    if (now - this.lastPruneAt > Math.max(this.windowMs, 6e4) || this.buckets.size > this.maxKeys) {
      this.prune(now);
    }
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const resetAt2 = oldest + this.windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt2 - now) / 1e3));
      this.buckets.set(key, active);
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        resetAt: resetAt2,
        retryAfterSeconds
      };
    }
    active.push(now);
    this.buckets.set(key, active);
    const resetAt = active[0] + this.windowMs;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      resetAt,
      retryAfterSeconds: 0
    };
  }
  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
    this.lastPruneAt = now;
  }
  reset(key) {
    this.buckets.delete(key);
  }
  get size() {
    return this.buckets.size;
  }
};

// api-src/_supabaseAdmin.ts
var HYBRID_MEDIA_BUCKET_DEFAULT = "haxchat-media";
var hybridSyncLimiter = new SlidingWindowLimiter(120, 6e4);
var hybridDeleteLimiter = new SlidingWindowLimiter(30, 6e4);
var mediaUploadLimiter = new SlidingWindowLimiter(40, 6e4);
var cronCleanupLimiter = new SlidingWindowLimiter(10, 6e4);
var ALLOWED_MEDIA_MIME_PREFIXES = ["image/", "video/", "audio/"];
var ALLOWED_EXACT_MEDIA_MIMES = /* @__PURE__ */ new Set(["application/pdf"]);
var BLOCKED_MEDIA_MIMES = /* @__PURE__ */ new Set(["image/svg+xml", "text/html", "application/javascript"]);
function cleanEnvValue(raw) {
  if (!raw) return "";
  let val = raw.trim();
  if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, "");
}
function formatSupabaseStorageError(rawMessage, fallback) {
  const msg = (rawMessage || "").trim();
  if (/forbidden use of secret api key in browser/i.test(msg)) {
    return "Supabase blocked a secret API key used with a browser User-Agent. Ensure SUPABASE_SECRET_KEY is only used server-side and VITE_SUPABASE_PUBLISHABLE_KEY is used in the browser.";
  }
  if (/headers must have required property 'authorization'/i.test(msg)) {
    return `Supabase Storage requires an Authorization header (${msg}). Verify SUPABASE_SECRET_KEY in Vercel is a valid secret key (sb_secret_...) or legacy service_role JWT (eyJ...) for this exact project, then redeploy.`;
  }
  if (/invalid compact jws|invalid jwt|jws|signature verification failed|unregistered api key|invalid api key/i.test(msg)) {
    return `Supabase rejected SUPABASE_SECRET_KEY (${msg}). The key in Vercel does not match this project or is invalid/revoked \u2014 copy the active Secret key (sb_secret_...) or Legacy service_role JWT (eyJ...) from Supabase Dashboard \u2192 Settings \u2192 API Keys for the exact same project as SUPABASE_URL (no quotes/spaces), then redeploy.`;
  }
  return msg || fallback;
}
function getSupabaseAdminKeyCandidates() {
  const entries = [
    ["HAXCHAT_SUPABASE_SERVICE_ROLE_KEY", process.env.HAXCHAT_SUPABASE_SERVICE_ROLE_KEY],
    ["SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY],
    ["HAXCHAT_SUPABASE_SECRET_KEY", process.env.HAXCHAT_SUPABASE_SECRET_KEY],
    ["SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY]
  ];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const [name, raw] of entries) {
    const value = cleanEnvValue(raw);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push({ name, value, format: detectSupabaseKeyFormat(value) });
  }
  return out;
}
function getSupabaseServerConfig() {
  const url = cleanEnvValue(
    process.env.HAXCHAT_SUPABASE_URL || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  ).replace(/\/+$/, "");
  const candidates = getSupabaseAdminKeyCandidates();
  const primary = candidates[0];
  const secretKey = primary?.value || "";
  const secretKeySource = primary?.name || "missing";
  const bucket = cleanEnvValue(
    process.env.SUPABASE_MEDIA_BUCKET || process.env.SUPABASE_BUCKET || process.env.HAXCHAT_SUPABASE_MEDIA_BUCKET || process.env.HAXCHAT_SUPABASE_BUCKET || process.env.VITE_SUPABASE_MEDIA_BUCKET || process.env.VITE_SUPABASE_BUCKET || HYBRID_MEDIA_BUCKET_DEFAULT
  );
  const rtdbUrl = cleanEnvValue(process.env.FIREBASE_DATABASE_URL || process.env.VITE_FIREBASE_DATABASE_URL).replace(/\/+$/, "");
  const rtdbAuthSecret = cleanEnvValue(process.env.FIREBASE_DATABASE_AUTH_SECRET);
  return {
    supabaseConfigured: Boolean(url && secretKey),
    supabaseUrl: url,
    supabaseSecretKey: secretKey,
    secretKeySource,
    bucket,
    rtdbConfigured: Boolean(rtdbUrl),
    rtdbUrl,
    rtdbAuthSecret
  };
}
function detectSupabaseKeyFormat(key) {
  if (!key) return "missing";
  if (key.startsWith("sb_secret_")) return "sb_secret";
  if (key.startsWith("sb_publishable_")) return "sb_publishable";
  if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return "legacy_jwt";
  return "other";
}
function isSupabaseKeyRejectedError(rawMessage) {
  const msg = (rawMessage || "").trim();
  return /invalid compact jws|invalid jwt|jws|signature verification failed|unregistered api key|invalid api key|must have required property 'authorization'/i.test(msg);
}
var cachedClient = null;
var cachedKey = "";
var verifiedKeyValue = "";
var verifiedKeySource = "";
function buildAdminClient(url, key) {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}
function getSupabaseAdminClient() {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseConfigured) return null;
  const activeKey = verifiedKeyValue && getSupabaseAdminKeyCandidates().some((c) => c.value === verifiedKeyValue) ? verifiedKeyValue : cfg.supabaseSecretKey;
  const cacheSignature = `${cfg.supabaseUrl}|${activeKey.slice(0, 12)}|${activeKey.length}`;
  if (!cachedClient || cachedKey !== cacheSignature) {
    cachedClient = buildAdminClient(cfg.supabaseUrl, activeKey);
    cachedKey = cacheSignature;
  }
  return cachedClient;
}
async function resolveWorkingSupabaseClient(bucketName) {
  const cfg = getSupabaseServerConfig();
  const candidates = getSupabaseAdminKeyCandidates();
  if (!cfg.supabaseUrl || candidates.length === 0) {
    return {
      ok: false,
      client: null,
      keySource: "missing",
      keyFormat: "missing",
      created: false,
      error: "Missing SUPABASE_URL / HAXCHAT_SUPABASE_URL or server secret key."
    };
  }
  const ordered = verifiedKeyValue ? [
    ...candidates.filter((c) => c.value === verifiedKeyValue),
    ...candidates.filter((c) => c.value !== verifiedKeyValue)
  ] : candidates;
  let lastError = "Unable to verify or create storage bucket.";
  let lastCandidate = ordered[0];
  for (const cand of ordered) {
    lastCandidate = cand;
    if (cand.format === "sb_publishable") {
      lastError = `${cand.name} is a publishable key (sb_publishable_...). Use a service_role JWT (eyJ...) or secret key (sb_secret_...).`;
      continue;
    }
    const client = buildAdminClient(cfg.supabaseUrl, cand.value);
    const check = await ensureStorageBucketExists(client, bucketName);
    if (check.ok) {
      verifiedKeyValue = cand.value;
      verifiedKeySource = cand.name;
      cachedClient = client;
      cachedKey = `${cfg.supabaseUrl}|${cand.value.slice(0, 12)}|${cand.value.length}`;
      return {
        ok: true,
        client,
        keySource: cand.name,
        keyFormat: cand.format,
        created: check.created
      };
    }
    lastError = check.error || lastError;
    if (!isSupabaseKeyRejectedError(check.error)) {
      return {
        ok: false,
        client,
        keySource: cand.name,
        keyFormat: cand.format,
        created: false,
        error: lastError
      };
    }
  }
  return {
    ok: false,
    client: null,
    keySource: lastCandidate.name,
    keyFormat: lastCandidate.format,
    created: false,
    error: lastError
  };
}
var HYBRID_MEDIA_ALLOWED_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/3gpp",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/webm",
  "audio/wav",
  "application/pdf"
];
async function ensureStorageBucketExists(supabase, bucketName) {
  try {
    const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
    if (listErr) {
      return {
        ok: false,
        created: false,
        error: formatSupabaseStorageError(listErr.message, "Unable to list Supabase Storage buckets.")
      };
    }
    const existingBucket = Array.isArray(buckets) ? buckets.find((b) => b.name === bucketName || b.id === bucketName) : void 0;
    if (existingBucket) {
      const mimes = Array.isArray(existingBucket.allowed_mime_types) ? existingBucket.allowed_mime_types : null;
      const missingVideoMime = Boolean(mimes && !mimes.includes("video/quicktime"));
      if (existingBucket.public !== true || missingVideoMime) {
        const { error: updateErr } = await supabase.storage.updateBucket(bucketName, {
          public: true,
          fileSizeLimit: 52428800,
          allowedMimeTypes: HYBRID_MEDIA_ALLOWED_MIMES
        });
        if (updateErr) {
          console.warn("[SUPABASE BUCKET UPDATE WARN]", bucketName, updateErr.message);
        }
      }
      return { ok: true, created: false };
    }
    const { error: createErr } = await supabase.storage.createBucket(bucketName, {
      public: true,
      fileSizeLimit: 52428800,
      allowedMimeTypes: HYBRID_MEDIA_ALLOWED_MIMES
    });
    if (createErr) {
      if (/already exists|duplicate/i.test(createErr.message)) {
        return { ok: true, created: false };
      }
      return {
        ok: false,
        created: false,
        error: formatSupabaseStorageError(createErr.message, `Unable to create bucket "${bucketName}".`)
      };
    }
    return { ok: true, created: true };
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    return {
      ok: false,
      created: false,
      error: formatSupabaseStorageError(raw, "Unable to verify or create storage bucket.")
    };
  }
}
function sanitizeStoragePath(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^\/+/, "");
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.includes("..") || trimmed.includes("\\") || trimmed.includes("\0")) return null;
  if (!/^[a-zA-Z0-9._\-\/]+$/.test(trimmed)) return null;
  return trimmed;
}
function sanitizeFileName(raw) {
  const base = raw.trim().replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_+/g, "_").slice(0, 96);
  return base || `file_${Date.now()}`;
}
function isSafeMediaMime(mime) {
  const clean = (mime || "").toLowerCase().split(";")[0].trim();
  if (!clean || BLOCKED_MEDIA_MIMES.has(clean)) return false;
  if (ALLOWED_EXACT_MEDIA_MIMES.has(clean)) return true;
  return ALLOWED_MEDIA_MIME_PREFIXES.some((prefix) => clean.startsWith(prefix));
}
function isValidRecordId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{3,128}$/.test(id);
}
function timingSafeSecretMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
async function rtdbRequest(path, method, body) {
  const cfg = getSupabaseServerConfig();
  if (!cfg.rtdbConfigured) {
    return { ok: false, status: 503, data: null, error: "FIREBASE_DATABASE_URL is not configured." };
  }
  const cleanPath = path.replace(/^\/+/, "").replace(/\.json$/, "");
  const authQs = cfg.rtdbAuthSecret ? `?auth=${encodeURIComponent(cfg.rtdbAuthSecret)}` : "";
  const url = `${cfg.rtdbUrl}/${cleanPath}.json${authQs}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1e4);
  try {
    const res = await fetch(url, {
      method,
      headers: body !== void 0 ? { "Content-Type": "application/json" } : void 0,
      body: body !== void 0 ? JSON.stringify(body) : void 0,
      signal: controller.signal
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return {
      ok: res.ok,
      status: res.status,
      data: parsed,
      error: res.ok ? void 0 : `RTDB HTTP ${res.status}`
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : "RTDB request failed."
    };
  } finally {
    clearTimeout(timeout);
  }
}
async function deleteStorageObjects(paths) {
  const cleanPaths = Array.from(
    new Set(paths.map((p) => sanitizeStoragePath(p)).filter((p) => Boolean(p)))
  );
  if (cleanPaths.length === 0) return { deleted: 0, errors: [] };
  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return { deleted: 0, errors: ["Supabase Storage admin client is not configured."] };
  }
  const { data, error } = await supabase.storage.from(cfg.bucket).remove(cleanPaths);
  if (error) {
    return { deleted: 0, errors: [`Storage remove failed: ${error.message}`] };
  }
  return { deleted: data?.length ?? cleanPaths.length, errors: [] };
}
async function cleanupExpiredUpdates() {
  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const nowMs = Date.now();
  const errors = [];
  const updateIds = /* @__PURE__ */ new Set();
  const storagePaths = /* @__PURE__ */ new Set();
  if (supabase) {
    const { data, error } = await supabase.from("updates").select("id, media_path, audio_path, expires_at").lte("expires_at", checkedAt).limit(200);
    if (error) {
      errors.push(`Supabase expired query failed: ${error.message}`);
    } else {
      for (const row of data || []) {
        if (row.id) updateIds.add(String(row.id));
        const mp = sanitizeStoragePath(row.media_path);
        const ap = sanitizeStoragePath(row.audio_path);
        if (mp) storagePaths.add(mp);
        if (ap) storagePaths.add(ap);
      }
    }
  } else {
    errors.push("Supabase server credentials are not configured.");
  }
  if (cfg.rtdbConfigured) {
    const rtdbScan = await rtdbRequest("updates", "GET");
    if (rtdbScan.ok && rtdbScan.data && typeof rtdbScan.data === "object") {
      for (const [id, record] of Object.entries(rtdbScan.data)) {
        if (!record || typeof record !== "object") continue;
        const expMs = typeof record.expires_at === "string" ? Date.parse(record.expires_at) : typeof record.expires_at === "number" ? record.expires_at : 0;
        if (expMs > 0 && expMs <= nowMs) {
          updateIds.add(id);
          const mp = sanitizeStoragePath(record.media_path);
          const ap = sanitizeStoragePath(record.audio_path);
          if (mp) storagePaths.add(mp);
          if (ap) storagePaths.add(ap);
        }
      }
    } else if (!rtdbScan.ok) {
      errors.push(rtdbScan.error || "Firebase RTDB expired scan failed.");
    }
  }
  let deletedStorageFiles = 0;
  if (storagePaths.size > 0 && supabase) {
    const res = await deleteStorageObjects(Array.from(storagePaths));
    deletedStorageFiles = res.deleted;
    errors.push(...res.errors);
  }
  let deletedRtdbCount = 0;
  const ids = Array.from(updateIds);
  if (ids.length > 0 && cfg.rtdbConfigured) {
    const patchBody = {};
    for (const id of ids) patchBody[id] = null;
    const rtdbDel = await rtdbRequest("updates", "PATCH", patchBody);
    if (rtdbDel.ok) {
      deletedRtdbCount = ids.length;
    } else {
      errors.push(rtdbDel.error || "Firebase RTDB update deletion failed.");
    }
  }
  let deletedDbCount = 0;
  if (ids.length > 0 && supabase) {
    const { error } = await supabase.from("updates").delete().in("id", ids);
    if (error) {
      errors.push(`Supabase update delete failed: ${error.message}`);
    } else {
      deletedDbCount = ids.length;
    }
  }
  return {
    ok: errors.length === 0,
    checkedAt,
    deletedDbCount,
    deletedRtdbCount,
    deletedStorageFiles,
    errors
  };
}

// api-src/_secretStore.ts
var ALLOWED_SMTP_PORTS = /* @__PURE__ */ new Set([25, 465, 587, 2525]);
function deriveEncryptionKey() {
  const explicit = (process.env.CONFIG_ENCRYPTION_KEY || "").trim();
  if (explicit) {
    return { key: crypto2.createHash("sha256").update(`haxchat-cfg:${explicit}`).digest(), source: "CONFIG_ENCRYPTION_KEY" };
  }
  const hmac = (process.env.OTP_HMAC_SECRET || "").trim();
  if (hmac) {
    return { key: crypto2.createHash("sha256").update(`haxchat-cfg:${hmac}`).digest(), source: "OTP_HMAC_SECRET" };
  }
  const sbSecret = (process.env.HAXCHAT_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.HAXCHAT_SUPABASE_SECRET_KEY || process.env.SUPABASE_SECRET_KEY || "").trim();
  if (sbSecret) {
    return { key: crypto2.createHash("sha256").update(`haxchat-cfg:${sbSecret}`).digest(), source: "SUPABASE_SECRET_KEY" };
  }
  return { key: null, source: "none" };
}
function isEncryptionReady() {
  return deriveEncryptionKey().key !== null;
}
function encryptSecretPayload(payload) {
  const { key } = deriveEncryptionKey();
  if (!key) {
    throw new Error("Server encryption key is not configured (set CONFIG_ENCRYPTION_KEY or SUPABASE_SECRET_KEY).");
  }
  const iv = crypto2.randomBytes(12);
  const cipher = crypto2.createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}
function decryptSecretPayload(encoded) {
  const { key } = deriveEncryptionKey();
  if (!key || !encoded || !encoded.startsWith("v1:")) return null;
  const parts = encoded.split(":");
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const ciphertext = Buffer.from(parts[3], "base64");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto2.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8"));
  } catch {
    return null;
  }
}
function isPrivateOrLoopbackHost(host) {
  const h = host.toLowerCase();
  if (h === "localhost" || h === "0.0.0.0" || h === "::1" || h.endsWith(".local") || h.endsWith(".internal")) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}
function validateSmtpInput(raw) {
  const user = typeof raw.user === "string" ? raw.user.trim() : "";
  const rawHost = typeof raw.host === "string" ? raw.host.trim() : "";
  const host = rawHost || (/@gmail\.com$/i.test(user) ? "smtp.gmail.com" : "");
  const portNum = Number(raw.port ?? 465);
  const rawPass = typeof raw.pass === "string" ? raw.pass : "";
  const pass = rawPass.replace(/\s+/g, "");
  const from = typeof raw.from === "string" && raw.from.trim() ? raw.from.trim() : user;
  if (!host || host.length > 253 || !/^[a-zA-Z0-9.-]+$/.test(host) || host.includes("..") || !host.includes(".")) {
    return { ok: false, error: "Enter a valid SMTP hostname (for example, smtp.gmail.com)." };
  }
  if (isPrivateOrLoopbackHost(host)) {
    return { ok: false, error: "Private or loopback SMTP hostnames are not allowed." };
  }
  if (!Number.isInteger(portNum) || !ALLOWED_SMTP_PORTS.has(portNum)) {
    return { ok: false, error: "SMTP port must be 465, 587, 25, or 2525." };
  }
  if (!user || user.length > 254 || /[\r\n\s]/.test(user)) {
    return { ok: false, error: "Enter a valid SMTP username or email address." };
  }
  if (!from || from.length > 254 || /[\r\n]/.test(from)) {
    return { ok: false, error: "Enter a valid Sender (From) address without line breaks." };
  }
  const emailMatch = from.match(/<([^<>]+)>/);
  const extractedEmail = (emailMatch ? emailMatch[1] : from).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(extractedEmail)) {
    return { ok: false, error: "Sender (From) must include a valid email address." };
  }
  if (!pass && !raw.keepExistingPass) {
    return { ok: false, error: "Enter your SMTP password or Gmail App Password." };
  }
  if (pass && pass.length > 256) {
    return { ok: false, error: "SMTP password is too long." };
  }
  return {
    ok: true,
    value: {
      host,
      port: portNum,
      user,
      from,
      ...pass ? { pass } : {}
    }
  };
}
var cachedSmtpSecret = null;
var SECRET_CACHE_TTL_MS = 3e4;
function invalidateSmtpSecretCache() {
  cachedSmtpSecret = null;
}
async function loadSmtpSecretFromDb(forceFresh = false) {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseConfigured) {
    return { secret: null, meta: null, dbReady: false };
  }
  if (!forceFresh && cachedSmtpSecret && Date.now() - cachedSmtpSecret.fetchedAt < SECRET_CACHE_TTL_MS) {
    return { secret: cachedSmtpSecret.value, meta: cachedSmtpSecret.meta, dbReady: true };
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) return { secret: null, meta: null, dbReady: false };
  try {
    const { data, error } = await supabase.from("server_secrets").select("id, payload_encrypted, metadata, updated_by, updated_at").eq("id", "smtp").maybeSingle();
    if (error) {
      return { secret: null, meta: null, dbReady: false };
    }
    if (!data) {
      cachedSmtpSecret = { value: null, meta: null, fetchedAt: Date.now() };
      return { secret: null, meta: null, dbReady: true };
    }
    const decrypted = decryptSecretPayload(String(data.payload_encrypted || ""));
    const rawMeta = data.metadata && typeof data.metadata === "object" ? data.metadata : {};
    const meta = {
      configured: Boolean(decrypted && decrypted.host && decrypted.user && decrypted.pass && decrypted.from),
      host: typeof rawMeta.host === "string" ? rawMeta.host : decrypted?.host || "",
      port: typeof rawMeta.port === "number" ? rawMeta.port : decrypted?.port || 465,
      user: typeof rawMeta.user === "string" ? rawMeta.user : decrypted?.user || "",
      from: typeof rawMeta.from === "string" ? rawMeta.from : decrypted?.from || "",
      hasPassword: Boolean(decrypted?.pass),
      updatedBy: typeof data.updated_by === "string" ? data.updated_by : null,
      updatedAt: typeof data.updated_at === "string" ? data.updated_at : null
    };
    cachedSmtpSecret = { value: decrypted, meta, fetchedAt: Date.now() };
    return { secret: decrypted, meta, dbReady: true };
  } catch {
    return { secret: null, meta: null, dbReady: false };
  }
}
async function saveSmtpSecretToDb(secret, updatedByUid) {
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return {
      ok: false,
      error: "Encrypted database storage requires SUPABASE_URL and SUPABASE_SECRET_KEY on the server."
    };
  }
  let encrypted;
  try {
    encrypted = encryptSecretPayload(secret);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Server encryption key is not configured (set CONFIG_ENCRYPTION_KEY or SUPABASE_SECRET_KEY)."
    };
  }
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const metadata = {
    host: secret.host,
    port: secret.port,
    user: secret.user,
    from: secret.from,
    hasPassword: true
  };
  const { error } = await supabase.from("server_secrets").upsert(
    {
      id: "smtp",
      payload_encrypted: encrypted,
      metadata,
      updated_by: updatedByUid,
      updated_at: updatedAt
    },
    { onConflict: "id" }
  );
  if (error) {
    return {
      ok: false,
      error: error.message.includes("server_secrets") ? "Run the latest supabase/schema.sql in Supabase SQL Editor to create the server_secrets table." : `Failed to save encrypted SMTP config: ${error.message}`
    };
  }
  invalidateSmtpSecretCache();
  return {
    ok: true,
    meta: {
      configured: true,
      host: secret.host,
      port: secret.port,
      user: secret.user,
      from: secret.from,
      hasPassword: true,
      updatedBy: updatedByUid,
      updatedAt
    }
  };
}
async function deleteSmtpSecretFromDb() {
  const supabase = getSupabaseAdminClient();
  if (!supabase) return { ok: false, error: "Supabase server client is not configured." };
  const { error } = await supabase.from("server_secrets").delete().eq("id", "smtp");
  if (error) return { ok: false, error: error.message };
  invalidateSmtpSecretCache();
  return { ok: true };
}
var DEFAULT_BRAND = {
  appName: "HAXCHAT",
  companyName: "HackifyPro",
  tagline: "Connect Freely. Communicate Securely.",
  supportEmail: "hackifypro@gmail.com",
  siteUrl: "https://haxchat.nileshbarela.site",
  alertSenderName: "HackifyPro Alert"
};
var cachedBrand = null;
async function resolveBrandConfig() {
  if (cachedBrand && Date.now() - cachedBrand.fetchedAt < 6e4) {
    return cachedBrand.value;
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) return DEFAULT_BRAND;
  try {
    const { data, error } = await supabase.from("app_config").select("payload").eq("id", "platform").maybeSingle();
    if (error || !data || !data.payload || typeof data.payload !== "object") {
      return DEFAULT_BRAND;
    }
    const p = data.payload;
    const brand = {
      appName: typeof p.appName === "string" && p.appName.trim() ? p.appName.trim().slice(0, 60) : DEFAULT_BRAND.appName,
      companyName: typeof p.companyName === "string" && p.companyName.trim() ? p.companyName.trim().slice(0, 60) : DEFAULT_BRAND.companyName,
      tagline: typeof p.tagline === "string" && p.tagline.trim() ? p.tagline.trim().slice(0, 140) : DEFAULT_BRAND.tagline,
      supportEmail: typeof p.supportEmail === "string" && p.supportEmail.trim() ? p.supportEmail.trim().slice(0, 254) : DEFAULT_BRAND.supportEmail,
      siteUrl: typeof p.siteUrl === "string" && p.siteUrl.trim() ? p.siteUrl.trim().slice(0, 200) : DEFAULT_BRAND.siteUrl,
      alertSenderName: typeof p.alertSenderName === "string" && p.alertSenderName.trim() ? p.alertSenderName.trim().slice(0, 80) : DEFAULT_BRAND.alertSenderName
    };
    cachedBrand = { value: brand, fetchedAt: Date.now() };
    return brand;
  } catch {
    return DEFAULT_BRAND;
  }
}

// api-src/_shared.ts
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import nodemailer from "nodemailer";
var ADMIN_BOOTSTRAP_EMAILS = ["barelanilesh483@gmail.com", "hackifypro@gmail.com"];
var DEFAULT_FIREBASE_PROJECT_ID = "haxchat-855fb";
var healthLimiter = new SlidingWindowLimiter(120, 6e4);
var emailStatusLimiter = new SlidingWindowLimiter(40, 6e4);
var emailSendIpLimiter = new SlidingWindowLimiter(25, 15 * 6e4);
var emailSendUserLimiter = new SlidingWindowLimiter(12, 15 * 6e4);
var emailSendAdminLimiter = new SlidingWindowLimiter(40, 15 * 6e4);
var emailCooldownLimiter = new SlidingWindowLimiter(1, 3e3);
var adminStatusLimiter = new SlidingWindowLimiter(30, 6e4);
var otpStatusLimiter = new SlidingWindowLimiter(60, 6e4);
function getFirebaseProjectId() {
  return (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID).trim() || DEFAULT_FIREBASE_PROJECT_ID;
}
function getFirebaseAdminAuth() {
  const projectId = getFirebaseProjectId();
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}
function getSmtpConfig() {
  const user = (process.env.SMTP_USER || "").trim();
  const rawHost = (process.env.SMTP_HOST || "").trim();
  const host = rawHost || (/@gmail\.com$/i.test(user) ? "smtp.gmail.com" : "");
  const rawPort = Number(process.env.SMTP_PORT || 465);
  const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 465;
  const pass = (process.env.SMTP_APP_PASSWORD || process.env.SMTP_PASS || "").replace(/\s+/g, "");
  const from = (process.env.SMTP_FROM || process.env.EMAIL_FROM || user).trim();
  const missing = [];
  if (!host) missing.push("SMTP_HOST");
  if (!user) missing.push("SMTP_USER");
  if (!pass) missing.push("SMTP_APP_PASSWORD");
  if (!from) missing.push("SMTP_FROM");
  return {
    configured: missing.length === 0,
    host: host || null,
    port,
    user,
    pass,
    from,
    missing
  };
}
async function resolveSmtpConfig() {
  const { secret } = await loadSmtpSecretFromDb();
  if (secret && secret.host && secret.user && secret.pass && secret.from) {
    return {
      configured: true,
      host: secret.host,
      port: secret.port || 465,
      user: secret.user,
      pass: secret.pass,
      from: secret.from,
      missing: [],
      source: "database"
    };
  }
  const envCfg = getSmtpConfig();
  return {
    ...envCfg,
    source: envCfg.configured ? "env" : "none"
  };
}
function extractClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim().length > 0) {
    return forwarded.split(",")[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return forwarded[0].split(",")[0].trim();
  }
  const realIp = req.headers["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim().length > 0) {
    return realIp.trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}
function isCallerAdmin(decoded) {
  const email = (decoded.email || "").trim().toLowerCase();
  return Boolean(decoded.email_verified) && (ADMIN_BOOTSTRAP_EMAILS.includes(email) || decoded.admin === true);
}
async function verifyBearerToken(req) {
  const header = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (!token) return null;
  try {
    return await getFirebaseAdminAuth().verifyIdToken(token);
  } catch {
    return null;
  }
}
function setRateLimitHeaders(res, result) {
  res.setHeader("X-RateLimit-Limit", String(result.limit));
  res.setHeader("X-RateLimit-Remaining", String(result.remaining));
  res.setHeader("X-RateLimit-Reset", String(Math.ceil(result.resetAt / 1e3)));
  if (!result.allowed) {
    res.setHeader("Retry-After", String(result.retryAfterSeconds));
  }
}
function checkRateLimitOrReject(res, limiter, key, messagePrefix) {
  const result = limiter.consume(key);
  setRateLimitHeaders(res, result);
  if (!result.allowed) {
    sendJson(res, 429, {
      error: `${messagePrefix}. Please wait ${result.retryAfterSeconds}s and try again.`,
      retryAfterSeconds: result.retryAfterSeconds
    });
    return false;
  }
  return true;
}
function sendJson(res, statusCode, payload) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (typeof res.status === "function" && typeof res.json === "function") {
    const nextRes = res.status(statusCode);
    if (typeof nextRes?.json === "function") {
      nextRes.json(payload);
      return;
    }
  }
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}
async function readJsonBody(req, maxBytes = 64 * 1024) {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    return req.body;
  }
  if (typeof req.body === "string") {
    if (req.body.length > maxBytes) throw new Error("Payload too large");
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return await new Promise((resolve, reject) => {
    let raw = "";
    let size = 0;
    req.on("data", (chunk) => {
      const str = typeof chunk === "string" ? chunk : String(chunk);
      size += str.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        return;
      }
      raw += str;
    });
    req.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(
          parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
        );
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}
var ALLOWED_EMAIL_CATEGORIES = [
  "welcome",
  "feedback_ack",
  "feedback_reply",
  "complaint_ack",
  "complaint_update",
  "support_reply",
  "admin_test",
  "admin_custom"
];
var ADMIN_EMAIL_CATEGORIES = [
  "feedback_reply",
  "complaint_update",
  "support_reply",
  "admin_test",
  "admin_custom"
];
function escapeHtml(input) {
  return input.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function buildBrandedEmail(opts) {
  const appName = (opts.brand?.appName || "HAXCHAT").trim();
  const companyName = (opts.brand?.companyName || "HackifyPro").trim();
  const refHtml = opts.referenceId ? `<div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#0F1A14;border:1px solid #1E3328;font-family:monospace;font-size:13px;color:#39E879;">Reference ID: <strong>${escapeHtml(opts.referenceId)}</strong>${opts.statusLabel ? `<br/><span style="color:#E6F2EC;">Status: <strong>${escapeHtml(opts.statusLabel)}</strong></span>` : ""}</div>` : opts.statusLabel ? `<div style="margin:16px 0;padding:12px 16px;border-radius:10px;background:#0F1A14;border:1px solid #1E3328;font-size:13px;color:#E6F2EC;">Status: <strong style="color:#39E879;">${escapeHtml(opts.statusLabel)}</strong></div>` : "";
  const paragraphsHtml = opts.bodyLines.map(
    (line) => `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#C8DDD1;">${escapeHtml(line).replace(/\n/g, "<br/>")}</p>`
  ).join("");
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#080D0B;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#E6F2EC;">
    <div style="max-width:560px;margin:0 auto;background:#101915;border:1px solid #1F3228;border-radius:16px;padding:28px;">
      <div style="font-weight:800;font-size:18px;color:#39E879;letter-spacing:0.02em;margin-bottom:4px;">${escapeHtml(appName)}</div>
      <div style="font-size:11px;color:#82A090;margin-bottom:20px;">by ${escapeHtml(companyName)}</div>
      <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;color:#FFFFFF;">${escapeHtml(opts.heading)}</h1>
      <p style="margin:0 0 12px 0;font-size:14px;color:#E6F2EC;">${escapeHtml(opts.greeting)}</p>
      ${paragraphsHtml}
      ${refHtml}
      <hr style="border:none;border-top:1px solid #1F3228;margin:22px 0;" />
      <p style="margin:0;font-size:12px;color:#82A090;">${escapeHtml(opts.footerNote || `Thank you for using ${appName} by ${companyName}. If you need help, visit Help & Support inside the app.`)}</p>
    </div>
  </body></html>`;
  const text = [
    `${appName} by ${companyName}`,
    "",
    opts.heading,
    "",
    opts.greeting,
    "",
    ...opts.bodyLines,
    opts.referenceId ? `
Reference ID: ${opts.referenceId}` : "",
    opts.statusLabel ? `Status: ${opts.statusLabel}` : "",
    "",
    opts.footerNote || `Thank you for using ${appName} by ${companyName}.`
  ].filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n");
  return { html, text };
}
function buildEmailPayload(params) {
  const { category, recipientName, customSubject, messageBody, referenceId, statusLabel, rating, brand } = params;
  const appName = (brand?.appName || "HAXCHAT").trim();
  let subject = customSubject || `Update from ${appName}`;
  let built = buildBrandedEmail({
    heading: subject,
    greeting: `Hi ${recipientName},`,
    bodyLines: [messageBody || `You have a new update from ${appName}.`],
    referenceId,
    statusLabel,
    brand
  });
  if (category === "welcome") {
    subject = customSubject || `Welcome to ${appName}!`;
    built = buildBrandedEmail({
      heading: `Welcome to ${appName}, ${recipientName}!`,
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        messageBody || `We are thrilled to have you on ${appName} \u2014 your private space for fast chats, HD voice & video calls, updates, and communities.`,
        "Quick tips to get started:",
        "\u2022 Search @username or sync your contacts to start chatting right away.\n\u2022 Open Help & Support inside Chats anytime you need our team.\n\u2022 Customize your chat wallpaper, privacy settings, and notifications from Settings."
      ],
      statusLabel: statusLabel || "Account Ready",
      brand
    });
  } else if (category === "feedback_ack") {
    subject = `Thank you for your feedback${referenceId ? ` (${referenceId})` : ""} \u2014 ${appName}`;
    built = buildBrandedEmail({
      heading: "Thank you for your feedback!",
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        `We have received your feedback${rating ? ` (${rating}/5 stars)` : ""} and our team truly appreciates you taking the time to help improve ${appName}.`,
        messageBody ? `Your message:
${messageBody}` : "",
        "If a follow-up is needed, we will reply to this email address and update your feedback status in the app."
      ].filter(Boolean),
      referenceId,
      statusLabel: "Received",
      brand
    });
  } else if (category === "complaint_ack") {
    subject = `Complaint received: ${referenceId || "Tracking Confirmation"} \u2014 ${appName}`;
    built = buildBrandedEmail({
      heading: "Your complaint has been registered",
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        `We have received your complaint${customSubject ? ` regarding "${customSubject}"` : ""}. Our team will review it carefully.`,
        messageBody ? `Summary:
${messageBody}` : "",
        `You can track the live status anytime under Help & Support \u2192 Complaints & Status inside ${appName}.`
      ].filter(Boolean),
      referenceId,
      statusLabel: "Open",
      brand
    });
  } else if (category === "complaint_update") {
    subject = `Complaint update${referenceId ? ` (${referenceId})` : ""}${statusLabel ? `: ${statusLabel}` : ""} \u2014 ${appName}`;
    built = buildBrandedEmail({
      heading: "Update on your complaint",
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        `The status of your complaint${customSubject ? ` ("${customSubject}")` : ""} has been updated.`,
        messageBody || `Please open Complaints & Status in ${appName} to view the latest details.`
      ],
      referenceId,
      statusLabel: statusLabel || "Updated",
      brand
    });
  } else if (category === "feedback_reply") {
    subject = `Reply to your feedback${referenceId ? ` (${referenceId})` : ""} \u2014 ${appName}`;
    built = buildBrandedEmail({
      heading: "Our team replied to your feedback",
      greeting: `Hi ${recipientName},`,
      bodyLines: [messageBody || `Thank you again for sharing your feedback with ${appName}.`],
      referenceId,
      statusLabel: statusLabel || "Reviewed",
      brand
    });
  } else if (category === "support_reply") {
    subject = customSubject || `New reply from ${appName} Support`;
    built = buildBrandedEmail({
      heading: `${appName} Support replied`,
      greeting: `Hi ${recipientName},`,
      bodyLines: [messageBody || `You have a new message in your ${appName} Help & Support live chat.`],
      statusLabel,
      brand
    });
  } else if (category === "admin_test") {
    subject = customSubject || `${appName} SMTP Test Email`;
    built = buildBrandedEmail({
      heading: "SMTP Email Delivery Test",
      greeting: `Hi ${recipientName},`,
      bodyLines: [
        messageBody || `This is a test email from the ${appName} Admin Panel confirming that SMTP delivery is working properly.`
      ],
      statusLabel: "Delivered",
      brand
    });
  }
  const safeSubject = subject.replace(/[\r\n]+/g, " ").trim().slice(0, 180) || "Update from HAXCHAT";
  return {
    subject: safeSubject,
    html: built.html,
    text: built.text,
    bodyPreview: built.text.slice(0, 1500)
  };
}
async function deliverEmailViaSmtp(params) {
  const { smtp, toEmail, subject, text, html, bodyPreview } = params;
  if (!smtp.configured || !smtp.host) {
    return {
      sent: false,
      status: "not_configured",
      toEmail,
      subject,
      bodyPreview,
      errorMessage: `SMTP is not configured on this server (missing: ${smtp.missing.join(", ")}).`
    };
  }
  const safeFrom = smtp.from.replace(/[\r\n]+/g, " ").trim();
  const safeTo = toEmail.replace(/[\r\n]+/g, "").trim();
  const trySendWithPort = async (port) => {
    const transporter = createSmtpTransporter({ ...smtp, port });
    return transporter.sendMail({
      from: safeFrom,
      to: safeTo,
      subject,
      text,
      html
    });
  };
  try {
    const info = await trySendWithPort(smtp.port);
    return {
      sent: true,
      status: "sent",
      toEmail: safeTo,
      subject,
      bodyPreview,
      smtpHost: smtp.host,
      messageId: typeof info.messageId === "string" ? info.messageId.slice(0, 200) : ""
    };
  } catch (err) {
    if (smtp.port === 465 && isConnectionError(err)) {
      try {
        const info = await trySendWithPort(587);
        return {
          sent: true,
          status: "sent",
          toEmail: safeTo,
          subject,
          bodyPreview,
          smtpHost: smtp.host,
          messageId: typeof info.messageId === "string" ? info.messageId.slice(0, 200) : ""
        };
      } catch (fallbackErr) {
        return {
          sent: false,
          status: "failed",
          toEmail: safeTo,
          subject,
          bodyPreview,
          smtpHost: smtp.host,
          errorMessage: formatSmtpError(fallbackErr, 587, "SMTP delivery failed (ports 465 & 587)")
        };
      }
    }
    const errorMessage = formatSmtpError(err, smtp.port, "SMTP delivery failed");
    return {
      sent: false,
      status: "failed",
      toEmail: safeTo,
      subject,
      bodyPreview,
      smtpHost: smtp.host,
      errorMessage
    };
  }
}
function isConnectionError(err) {
  const code = typeof err === "object" && err !== null && "code" in err ? String(err.code || "") : "";
  return code === "ETIMEDOUT" || code === "ESOCKET" || code === "ECONNECTION" || code === "ECONNREFUSED";
}
function createSmtpTransporter(smtp) {
  return nodemailer.createTransport({
    host: smtp.host || "",
    port: smtp.port,
    secure: smtp.port === 465,
    requireTLS: smtp.port === 587,
    auth: {
      user: smtp.user,
      pass: smtp.pass
    },
    connectionTimeout: 12e3,
    greetingTimeout: 1e4,
    socketTimeout: 15e3
  });
}
function formatSmtpError(err, port, fallbackLabel) {
  const code = typeof err === "object" && err !== null && "code" in err ? String(err.code || "") : "";
  const responseCode = typeof err === "object" && err !== null && "responseCode" in err ? String(err.responseCode || "") : "";
  console.error("[EMAIL SMTP ERROR]", code || "UNKNOWN", responseCode || "");
  if (code === "EAUTH" || responseCode === "535") {
    return "SMTP login failed (535). Check your email ID and use a 16-character Google App Password (with 2-Step Verification enabled).";
  }
  if (code === "ETIMEDOUT" || code === "ESOCKET" || code === "ECONNECTION" || code === "ECONNREFUSED") {
    return port === 465 ? `SMTP server unreachable on port 465 (${code}). Try port 587 (STARTTLS) if port 465 is blocked by your host.` : `SMTP server unreachable on port ${port} (${code}). Check SMTP Host and Port.`;
  }
  if (code === "EENVELOPE" || responseCode === "550" || responseCode === "553") {
    return `Recipient or sender address rejected (${responseCode || code}). Check Sender (SMTP_FROM) and recipient email.`;
  }
  return `${fallbackLabel}${code ? ` (${code})` : ""}.`;
}
async function verifySmtpConnection(smtp) {
  if (!smtp.configured || !smtp.host) {
    return {
      ok: false,
      error: `SMTP is not configured (missing: ${smtp.missing.join(", ")}).`
    };
  }
  try {
    const transporter = createSmtpTransporter(smtp);
    await transporter.verify();
    return {
      ok: true,
      host: smtp.host,
      port: smtp.port,
      message: `Connected successfully to ${smtp.host}:${smtp.port}.`
    };
  } catch (err) {
    if (smtp.port === 465 && isConnectionError(err)) {
      try {
        const fallbackTransporter = createSmtpTransporter({ ...smtp, port: 587 });
        await fallbackTransporter.verify();
        return {
          ok: true,
          host: smtp.host,
          port: 587,
          message: `Port 465 unreachable \u2014 connected successfully via ${smtp.host}:587 (STARTTLS). Recommend saving port 587.`
        };
      } catch (fallbackErr) {
        return {
          ok: false,
          host: smtp.host,
          port: 587,
          error: formatSmtpError(fallbackErr, 587, "SMTP verification failed on ports 465 & 587")
        };
      }
    }
    return {
      ok: false,
      host: smtp.host,
      port: smtp.port,
      error: formatSmtpError(err, smtp.port, "SMTP connection verification failed")
    };
  }
}
function isValidEmailAddress(email) {
  if (!email || email.length > 254 || /[\r\n]/.test(email)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// api-src/admin/broadcast-email.ts
async function loadAllUserEmails() {
  const map = /* @__PURE__ */ new Map();
  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const [{ data: privateRows, error: pErr }, { data: userRows }] = await Promise.all([
        supabase.from("user_private_info").select("uid, email").limit(1e3),
        supabase.from("users").select("id, display_name, username").limit(1e3)
      ]);
      if (!pErr && Array.isArray(privateRows)) {
        const userMeta = /* @__PURE__ */ new Map();
        for (const u of userRows || []) {
          if (u.id) {
            userMeta.set(String(u.id), {
              displayName: typeof u.display_name === "string" && u.display_name.trim() ? u.display_name.trim() : "there",
              username: typeof u.username === "string" ? u.username.trim() : void 0
            });
          }
        }
        for (const row of privateRows) {
          const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
          if (!isValidEmailAddress(email) || map.has(email)) continue;
          const meta = userMeta.get(String(row.uid));
          map.set(email, {
            uid: String(row.uid || email),
            email,
            displayName: meta?.displayName || "there",
            username: meta?.username
          });
        }
      }
      if (map.size > 0) {
        return { recipients: Array.from(map.values()), source: "supabase" };
      }
    } catch {
    }
  }
  try {
    const auth = getFirebaseAdminAuth();
    let nextPageToken;
    do {
      const page = await auth.listUsers(1e3, nextPageToken);
      for (const u of page.users) {
        const email = (u.email || "").trim().toLowerCase();
        if (!isValidEmailAddress(email) || map.has(email)) continue;
        map.set(email, {
          uid: u.uid,
          email,
          displayName: (u.displayName || "").trim() || "there"
        });
      }
      nextPageToken = page.pageToken;
    } while (nextPageToken && map.size < 2e3);
    if (map.size > 0) {
      return { recipients: Array.from(map.values()), source: "firebase-auth" };
    }
  } catch (err) {
    return {
      recipients: [],
      source: "none",
      error: "Sync user_private_info to Supabase first (run supabase/schema.sql and click Sync All in Database & Sync) so all user emails can be loaded."
    };
  }
  return { recipients: [], source: "none" };
}
async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  if (!isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: "Administrator privileges required." });
    return;
  }
  if (req.method === "GET") {
    const loaded2 = await loadAllUserEmails();
    sendJson(res, 200, {
      count: loaded2.recipients.length,
      source: loaded2.source,
      recipients: loaded2.recipients,
      error: loaded2.error || null
    });
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req, 128 * 1024);
  } catch {
    sendJson(res, 413, { error: "Payload too large." });
    return;
  }
  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 180) : "";
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 2e3) : "";
  if (!subject || !message) {
    sendJson(res, 400, { error: "Subject and message are required." });
    return;
  }
  const includeAllUsers = body.includeAllUsers !== false;
  const loaded = includeAllUsers ? await loadAllUserEmails() : { recipients: [], source: "none" };
  const targetMap = /* @__PURE__ */ new Map();
  for (const r of loaded.recipients) {
    targetMap.set(r.email.toLowerCase(), r);
  }
  if (Array.isArray(body.extraEmails)) {
    for (const raw of body.extraEmails) {
      if (typeof raw !== "string") continue;
      const email = raw.trim().toLowerCase();
      if (!isValidEmailAddress(email) || targetMap.has(email)) continue;
      targetMap.set(email, { uid: email, email, displayName: "there" });
    }
  }
  const targets = Array.from(targetMap.values());
  if (targets.length === 0) {
    sendJson(res, 400, {
      error: loaded.error || "No user emails found. Run supabase/schema.sql & sync users in Database & Sync, or add email addresses manually."
    });
    return;
  }
  const [brand, smtp] = await Promise.all([resolveBrandConfig(), resolveSmtpConfig()]);
  if (!smtp.configured) {
    sendJson(res, 400, {
      error: `SMTP is not configured (missing: ${smtp.missing.join(", ")}).`
    });
    return;
  }
  let sent = 0;
  let failed = 0;
  const results = [];
  const BATCH_SIZE = 5;
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        const built = buildEmailPayload({
          category: "admin_custom",
          recipientName: recipient.displayName || "there",
          customSubject: subject,
          messageBody: message,
          referenceId: "",
          statusLabel: "",
          brand
        });
        const delivery = await deliverEmailViaSmtp({
          smtp,
          toEmail: recipient.email,
          subject: built.subject,
          text: built.text,
          html: built.html,
          bodyPreview: built.bodyPreview
        });
        if (delivery.sent) {
          sent += 1;
          results.push({ email: recipient.email, sent: true });
        } else {
          failed += 1;
          results.push({ email: recipient.email, sent: false, error: delivery.errorMessage });
        }
      })
    );
  }
  sendJson(res, 200, {
    ok: failed < targets.length,
    source: loaded.source,
    total: targets.length,
    sent,
    failed,
    results
  });
}

// api-src/admin/smtp-config.ts
function matchesStoredAccount(candidateHost, candidateUser, storedHost, storedUser) {
  if (!storedHost || !storedUser) return false;
  return candidateHost.trim().toLowerCase() === storedHost.trim().toLowerCase() && candidateUser.trim().toLowerCase() === storedUser.trim().toLowerCase();
}
async function resolveDraftOrActiveSmtp(body) {
  const hasDraftFields = Boolean(
    typeof body.host === "string" && body.host.trim() || typeof body.user === "string" && body.user.trim() || typeof body.pass === "string" && body.pass.trim() || typeof body.from === "string" && body.from.trim()
  );
  if (!hasDraftFields) {
    const active = await resolveSmtpConfig();
    return {
      ok: true,
      smtp: active,
      sourceLabel: active.source === "database" ? "Encrypted Database Config" : active.source === "env" ? "Deployment Environment Variables" : "Unconfigured"
    };
  }
  const existing = await loadSmtpSecretFromDb(true);
  const envCfg = getSmtpConfig();
  const rawUser = typeof body.user === "string" ? body.user.trim() : "";
  const rawHost = typeof body.host === "string" ? body.host.trim() : "";
  const candidateHost = rawHost || (/@gmail\.com$/i.test(rawUser) ? "smtp.gmail.com" : "");
  const dbMatches = Boolean(existing.secret?.pass) && matchesStoredAccount(candidateHost, rawUser, existing.secret?.host, existing.secret?.user);
  const envMatches = Boolean(envCfg.pass) && matchesStoredAccount(candidateHost, rawUser, envCfg.host, envCfg.user);
  const fallbackPass = dbMatches ? existing.secret?.pass || "" : envMatches ? envCfg.pass : "";
  const validated = validateSmtpInput({
    host: body.host,
    port: body.port,
    user: body.user,
    pass: body.pass,
    from: body.from,
    keepExistingPass: Boolean(fallbackPass)
  });
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }
  const finalPass = validated.value.pass || fallbackPass;
  if (!finalPass) {
    return {
      ok: false,
      error: "Enter your SMTP password or Gmail App Password to test this account."
    };
  }
  return {
    ok: true,
    smtp: {
      configured: true,
      host: validated.value.host,
      port: validated.value.port,
      user: validated.value.user,
      pass: finalPass,
      from: validated.value.from,
      missing: [],
      source: validated.value.pass ? "database" : dbMatches ? "database" : "env"
    },
    sourceLabel: validated.value.pass ? "Entered Form Credentials" : dbMatches ? "Encrypted Database Config" : "Deployment Environment Variables"
  };
}
async function handler2(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    await handleSmtpConfig(req, res);
  } catch (err) {
    console.error("[SMTP CONFIG HANDLER ERROR]", err instanceof Error ? err.message : err);
    sendJson(res, 500, {
      error: "Unexpected SMTP API error. Check Vercel Function Logs and environment variables."
    });
  }
}
async function handleSmtpConfig(req, res) {
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, adminStatusLimiter, `admin-smtp-cfg:${ip}`, "Too many SMTP configuration requests")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  if (!isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: "Administrator access with verified email is required." });
    return;
  }
  if (req.method === "GET") {
    const { secret, meta, dbReady } = await loadSmtpSecretFromDb(true);
    const envCfg = getSmtpConfig();
    const resolved = await resolveSmtpConfig();
    const dbConfigured = Boolean(secret && secret.host && secret.user && secret.pass && secret.from);
    sendJson(res, 200, {
      configured: resolved.configured,
      source: resolved.source,
      dbConfigured,
      envConfigured: envCfg.configured,
      dbStorageReady: dbReady,
      encryptionReady: isEncryptionReady(),
      host: meta?.host || envCfg.host || "",
      port: meta?.port || envCfg.port || 465,
      user: meta?.user || envCfg.user || "",
      from: meta?.from || envCfg.from || "",
      envHost: envCfg.host || "",
      envPort: envCfg.port || 465,
      envUser: envCfg.user || "",
      envFrom: envCfg.from || "",
      hasPassword: Boolean(secret?.pass || envCfg.pass),
      hasDbPassword: Boolean(secret?.pass),
      hasEnvPassword: Boolean(envCfg.pass),
      envMissing: envCfg.missing,
      updatedBy: meta?.updatedBy ?? null,
      updatedAt: meta?.updatedAt ?? null,
      missing: resolved.missing
    });
    return;
  }
  if (req.method === "DELETE") {
    const deleted = await deleteSmtpSecretFromDb();
    if (!deleted.ok) {
      sendJson(res, 400, { error: deleted.error || "Could not clear saved SMTP configuration." });
      return;
    }
    sendJson(res, 200, { ok: true, cleared: true });
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch {
    sendJson(res, 413, { error: "Payload too large." });
    return;
  }
  if (body.action === "verify") {
    const resolved = await resolveDraftOrActiveSmtp(body);
    if (!resolved.ok) {
      sendJson(res, 400, { ok: false, error: resolved.error });
      return;
    }
    const result = await verifySmtpConnection(resolved.smtp);
    sendJson(res, 200, {
      ...result,
      sourceLabel: resolved.sourceLabel
    });
    return;
  }
  if (body.action === "test") {
    const toEmail = typeof body.toEmail === "string" && body.toEmail.trim() ? body.toEmail.trim() : (decoded.email || "").trim();
    if (!isValidEmailAddress(toEmail)) {
      sendJson(res, 400, { error: "Provide a valid recipient email for the test." });
      return;
    }
    const resolved = await resolveDraftOrActiveSmtp(body);
    if (!resolved.ok) {
      sendJson(res, 400, { error: resolved.error });
      return;
    }
    const built = buildEmailPayload({
      category: "admin_test",
      recipientName: "Admin",
      customSubject: "HAXCHAT SMTP Test Email",
      messageBody: `Your SMTP delivery (${resolved.sourceLabel}) is active and working properly.`,
      referenceId: "",
      statusLabel: "Delivered"
    });
    const result = await deliverEmailViaSmtp({
      smtp: resolved.smtp,
      toEmail,
      subject: built.subject,
      text: built.text,
      html: built.html,
      bodyPreview: built.bodyPreview
    });
    sendJson(res, 200, {
      ...result,
      sourceLabel: resolved.sourceLabel
    });
    return;
  }
  const existing = await loadSmtpSecretFromDb(true);
  const rawUser = typeof body.user === "string" ? body.user.trim() : "";
  const rawHost = typeof body.host === "string" ? body.host.trim() : "";
  const candidateHost = rawHost || (/@gmail\.com$/i.test(rawUser) ? "smtp.gmail.com" : "");
  const canKeepExistingPass = Boolean(existing.secret?.pass) && matchesStoredAccount(candidateHost, rawUser, existing.secret?.host, existing.secret?.user);
  const validated = validateSmtpInput({
    host: body.host,
    port: body.port,
    user: body.user,
    pass: body.pass,
    from: body.from,
    keepExistingPass: canKeepExistingPass
  });
  if (!validated.ok) {
    sendJson(res, 400, { error: validated.error });
    return;
  }
  const finalPass = validated.value.pass || (canKeepExistingPass ? existing.secret?.pass || "" : "");
  if (!finalPass) {
    sendJson(res, 400, { error: "Enter your SMTP password or Gmail App Password." });
    return;
  }
  const saved = await saveSmtpSecretToDb(
    {
      host: validated.value.host,
      port: validated.value.port,
      user: validated.value.user,
      pass: finalPass,
      from: validated.value.from
    },
    decoded.uid
  );
  if (!saved.ok) {
    sendJson(res, 400, { error: saved.error });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    source: "database",
    meta: saved.meta
  });
}

// api-src/admin/smtp-status.ts
async function handler3(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, adminStatusLimiter, `admin-smtp:${ip}`, "Too many admin status checks")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  if (!isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: "Administrator access with verified email is required." });
    return;
  }
  const smtp = await resolveSmtpConfig();
  sendJson(res, 200, {
    configured: smtp.configured,
    source: smtp.source,
    checks: {
      SMTP_HOST: Boolean(smtp.host),
      SMTP_PORT: Boolean(smtp.port),
      SMTP_USER: Boolean(smtp.user),
      SMTP_APP_PASSWORD: Boolean(smtp.pass),
      EMAIL_FROM: Boolean(smtp.from),
      OTP_HMAC_SECRET: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
      GEMINI_API_KEY: Boolean(process.env.GEMINI_API_KEY?.trim()),
      GEMINI_MODEL: Boolean(process.env.GEMINI_MODEL?.trim()),
      TURN_URLS: Boolean(process.env.TURN_URLS?.trim()),
      TURN_USERNAME: Boolean(process.env.TURN_USERNAME?.trim()),
      TURN_CREDENTIAL: Boolean(process.env.TURN_CREDENTIAL?.trim()),
      VAPID_PUBLIC_KEY: Boolean(process.env.VAPID_PUBLIC_KEY?.trim())
    },
    storageMode: smtp.source === "database" ? "encrypted-db" : "serverless",
    rateLimiting: "active",
    adminBootstrapEmails: ADMIN_BOOTSTRAP_EMAILS,
    firebaseProjectId: getFirebaseProjectId()
  });
}

// api-src/cron/cleanup-updates.ts
async function handler4(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, cronCleanupLimiter, `cron-cleanup:${ip}`, "Too many cleanup calls")) {
    return;
  }
  const expectedSecret = (process.env.CRON_SECRET || "").trim();
  const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const xCron = typeof req.headers["x-cron-secret"] === "string" ? req.headers["x-cron-secret"].trim() : "";
  const provided = bearer || xCron;
  if (!expectedSecret || !timingSafeSecretMatch(provided, expectedSecret)) {
    sendJson(res, 401, { error: "Unauthorized cron request." });
    return;
  }
  const summary = await cleanupExpiredUpdates();
  sendJson(res, summary.ok ? 200 : 207, summary);
}

// api-src/email/send.ts
async function handler5(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const callerIsAdmin = isCallerAdmin(decoded);
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: "Request payload is too large." });
    return;
  }
  const rawCategory = typeof body.category === "string" ? body.category.trim() : "";
  if (!ALLOWED_EMAIL_CATEGORIES.includes(rawCategory)) {
    sendJson(res, 400, { error: "Invalid email category." });
    return;
  }
  const category = rawCategory;
  if (ADMIN_EMAIL_CATEGORIES.includes(category) && !callerIsAdmin) {
    sendJson(res, 403, { error: "Administrator privileges required to send this email." });
    return;
  }
  const callerEmail = (decoded.email || "").trim().toLowerCase();
  const requestedTo = typeof body.toEmail === "string" ? body.toEmail.trim() : "";
  const toEmail = ADMIN_EMAIL_CATEGORIES.includes(category) ? (requestedTo || callerEmail).slice(0, 254) : callerEmail.slice(0, 254);
  if (!isValidEmailAddress(toEmail)) {
    sendJson(res, 400, { error: "Valid recipient email address is required." });
    return;
  }
  const recipientName = typeof body.recipientName === "string" && body.recipientName.trim() ? body.recipientName.trim().slice(0, 80) : "there";
  const customSubject = typeof body.subject === "string" ? body.subject.trim().slice(0, 180) : "";
  const messageBody = typeof body.message === "string" ? body.message.trim().slice(0, 2e3) : "";
  const referenceId = typeof body.referenceId === "string" ? body.referenceId.trim().slice(0, 64) : "";
  const statusLabel = typeof body.statusLabel === "string" ? body.statusLabel.trim().slice(0, 60) : "";
  const rating = typeof body.rating === "number" && Number.isFinite(body.rating) ? Math.max(1, Math.min(5, Math.round(body.rating))) : void 0;
  const [brand, smtp] = await Promise.all([resolveBrandConfig(), resolveSmtpConfig()]);
  const built = buildEmailPayload({
    category,
    recipientName,
    customSubject,
    messageBody,
    referenceId,
    statusLabel,
    rating,
    brand
  });
  const result = await deliverEmailViaSmtp({
    smtp,
    toEmail,
    subject: built.subject,
    text: built.text,
    html: built.html,
    bodyPreview: built.bodyPreview
  });
  sendJson(res, 200, result);
}

// api-src/email/status.ts
async function handler6(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, emailStatusLimiter, `email-status:${ip}`, "Too many status checks")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const smtp = await resolveSmtpConfig();
  const admin = isCallerAdmin(decoded);
  sendJson(res, 200, {
    configured: smtp.configured,
    source: admin ? smtp.source : void 0,
    smtpHost: admin && smtp.configured ? smtp.host : null,
    smtpPort: admin && smtp.configured ? smtp.port : null,
    fromAddress: admin && smtp.configured ? smtp.from : null,
    host: admin && smtp.configured ? smtp.host : null,
    from: admin && smtp.configured ? smtp.from : null,
    missing: admin ? smtp.missing : [],
    missingCount: smtp.missing.length,
    rateLimiting: "otp-only"
  });
}

// api-src/health.ts
function handler7(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, healthLimiter, `health:${ip}`, "Too many health check requests")) {
    return;
  }
  sendJson(res, 200, {
    ok: true,
    service: "HAXCHAT by HackifyPro",
    runtime: "vercel-serverless",
    rateLimiting: "active"
  });
}

// api-src/hybrid/hard-delete.ts
async function handler8(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "DELETE") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridDeleteLimiter, `hybrid-delete:${ip}`, "Too many delete requests")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: "Payload too large." });
    return;
  }
  const targetType = typeof body.targetType === "string" ? body.targetType.trim() : "";
  if (!["message", "media", "update", "account"].includes(targetType)) {
    sendJson(res, 400, { error: "targetType must be message, media, update, or account." });
    return;
  }
  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  const admin = isCallerAdmin(decoded);
  const errors = [];
  const storagePathsToDelete = [];
  if (typeof body.mediaPath === "string") {
    const clean = sanitizeStoragePath(body.mediaPath);
    if (clean) storagePathsToDelete.push(clean);
  }
  if (typeof body.media_path === "string") {
    const clean = sanitizeStoragePath(body.media_path);
    if (clean) storagePathsToDelete.push(clean);
  }
  let deletedDb = false;
  let deletedRtdb = false;
  let deletedStorageFiles = 0;
  if (targetType === "message") {
    const messageId = body.messageId ?? body.id;
    const chatId = body.chatId ?? body.chat_id;
    if (!isValidRecordId(messageId) || !isValidRecordId(chatId)) {
      sendJson(res, 400, { error: "Valid chatId and messageId are required." });
      return;
    }
    let ownerUid = null;
    if (supabase) {
      const { data: msg } = await supabase.from("messages").select("id, sender_id, media_path").eq("id", messageId).eq("chat_id", chatId).maybeSingle();
      if (msg) {
        ownerUid = msg.sender_id;
        const mp = sanitizeStoragePath(msg.media_path);
        if (mp) storagePathsToDelete.push(mp);
      }
    }
    if (!ownerUid && cfg.rtdbConfigured) {
      const rtdbMsg = await rtdbRequest(`messages/${chatId}/${messageId}`, "GET");
      if (rtdbMsg.ok && rtdbMsg.data && typeof rtdbMsg.data === "object") {
        const rec = rtdbMsg.data;
        if (typeof rec.sender_id === "string") ownerUid = rec.sender_id;
        const mp = sanitizeStoragePath(rec.media_path);
        if (mp) storagePathsToDelete.push(mp);
      }
    }
    if (ownerUid && ownerUid !== decoded.uid && !admin) {
      sendJson(res, 403, { error: "You can only permanently delete your own messages." });
      return;
    }
    if (storagePathsToDelete.length > 0 && supabase) {
      const stRes = await deleteStorageObjects(storagePathsToDelete);
      deletedStorageFiles = stRes.deleted;
      errors.push(...stRes.errors);
    }
    if (cfg.rtdbConfigured) {
      const rtdbDel = await rtdbRequest(`messages/${chatId}/${messageId}`, "DELETE");
      deletedRtdb = rtdbDel.ok;
      if (!rtdbDel.ok) errors.push(rtdbDel.error || "RTDB message delete failed.");
    }
    if (supabase) {
      const { error } = await supabase.from("messages").delete().eq("id", messageId).eq("chat_id", chatId);
      deletedDb = !error;
      if (error) errors.push(`Supabase message delete failed: ${error.message}`);
    }
  } else if (targetType === "update") {
    const updateId = body.updateId ?? body.id;
    if (!isValidRecordId(updateId)) {
      sendJson(res, 400, { error: "Valid updateId is required." });
      return;
    }
    let ownerUid = null;
    if (supabase) {
      const { data: row } = await supabase.from("updates").select("id, author_uid, media_path, audio_path").eq("id", updateId).maybeSingle();
      if (row) {
        ownerUid = row.author_uid;
        const mp = sanitizeStoragePath(row.media_path);
        const ap = sanitizeStoragePath(row.audio_path);
        if (mp) storagePathsToDelete.push(mp);
        if (ap) storagePathsToDelete.push(ap);
      }
    }
    if (!ownerUid && cfg.rtdbConfigured) {
      const rtdbRow = await rtdbRequest(`updates/${updateId}`, "GET");
      if (rtdbRow.ok && rtdbRow.data && typeof rtdbRow.data === "object") {
        const rec = rtdbRow.data;
        if (typeof rec.author_uid === "string") ownerUid = rec.author_uid;
        const mp = sanitizeStoragePath(rec.media_path);
        const ap = sanitizeStoragePath(rec.audio_path);
        if (mp) storagePathsToDelete.push(mp);
        if (ap) storagePathsToDelete.push(ap);
      }
    }
    if (ownerUid && ownerUid !== decoded.uid && !admin) {
      sendJson(res, 403, { error: "You can only permanently delete your own updates." });
      return;
    }
    if (storagePathsToDelete.length > 0 && supabase) {
      const stRes = await deleteStorageObjects(storagePathsToDelete);
      deletedStorageFiles = stRes.deleted;
      errors.push(...stRes.errors);
    }
    if (cfg.rtdbConfigured) {
      const rtdbDel = await rtdbRequest(`updates/${updateId}`, "DELETE");
      deletedRtdb = rtdbDel.ok;
      if (!rtdbDel.ok) errors.push(rtdbDel.error || "RTDB update delete failed.");
    }
    if (supabase) {
      const { error } = await supabase.from("updates").delete().eq("id", updateId);
      deletedDb = !error;
      if (error) errors.push(`Supabase update delete failed: ${error.message}`);
    }
  } else if (targetType === "media") {
    const cleanPaths = Array.from(
      new Set(storagePathsToDelete.filter((p) => admin || p.split("/")[1] === decoded.uid))
    );
    if (cleanPaths.length === 0) {
      sendJson(res, 403, { error: "No owned media path supplied for deletion." });
      return;
    }
    if (supabase) {
      const stRes = await deleteStorageObjects(cleanPaths);
      deletedStorageFiles = stRes.deleted;
      errors.push(...stRes.errors);
    }
    if (supabase) {
      await supabase.from("messages").update({ media_url: null, media_path: null }).eq("sender_id", decoded.uid).in("media_path", cleanPaths);
      await supabase.from("updates").update({ media_url: null, media_path: null }).eq("author_uid", decoded.uid).in("media_path", cleanPaths);
      deletedDb = true;
    }
    deletedRtdb = true;
  } else if (targetType === "account") {
    const requestedUid = typeof body.uid === "string" && body.uid.trim() ? body.uid.trim() : decoded.uid;
    if (requestedUid !== decoded.uid && !admin) {
      sendJson(res, 403, { error: "You can only permanently delete your own account." });
      return;
    }
    const userChatIds = [];
    if (supabase) {
      const [{ data: userRow }, { data: userMsgs }, { data: userUpdates }, { data: userChats }] = await Promise.all([
        supabase.from("users").select("photo_path").eq("id", requestedUid).maybeSingle(),
        supabase.from("messages").select("media_path").eq("sender_id", requestedUid),
        supabase.from("updates").select("id, media_path, audio_path").eq("author_uid", requestedUid),
        supabase.from("chats").select("id").contains("participants", [requestedUid])
      ]);
      if (userRow?.photo_path) {
        const pp = sanitizeStoragePath(userRow.photo_path);
        if (pp) storagePathsToDelete.push(pp);
      }
      for (const m of userMsgs || []) {
        const mp = sanitizeStoragePath(m.media_path);
        if (mp) storagePathsToDelete.push(mp);
      }
      for (const u of userUpdates || []) {
        const mp = sanitizeStoragePath(u.media_path);
        const ap = sanitizeStoragePath(u.audio_path);
        if (mp) storagePathsToDelete.push(mp);
        if (ap) storagePathsToDelete.push(ap);
      }
      for (const c of userChats || []) {
        if (c.id) userChatIds.push(String(c.id));
      }
      if (storagePathsToDelete.length > 0) {
        const stRes = await deleteStorageObjects(storagePathsToDelete);
        deletedStorageFiles = stRes.deleted;
        errors.push(...stRes.errors);
      }
      const { error: msgDelErr } = await supabase.from("messages").delete().eq("sender_id", requestedUid);
      if (msgDelErr) errors.push(`Messages delete failed: ${msgDelErr.message}`);
      const { error: updDelErr } = await supabase.from("updates").delete().eq("author_uid", requestedUid);
      if (updDelErr) errors.push(`Updates delete failed: ${updDelErr.message}`);
      const { error: usrDelErr } = await supabase.from("users").delete().eq("id", requestedUid);
      if (usrDelErr) errors.push(`User delete failed: ${usrDelErr.message}`);
      deletedDb = !usrDelErr;
    }
    if (cfg.rtdbConfigured) {
      const rtdbUserDel = await rtdbRequest(`users/${requestedUid}`, "DELETE");
      if (!rtdbUserDel.ok) errors.push(rtdbUserDel.error || "RTDB user delete failed.");
      for (const cid of userChatIds.slice(0, 50)) {
        await rtdbRequest(`chats/${cid}`, "DELETE");
      }
      deletedRtdb = rtdbUserDel.ok;
    }
  }
  sendJson(res, errors.length === 0 ? 200 : 207, {
    ok: errors.length === 0,
    targetType,
    deletedDb,
    deletedRtdb,
    deletedStorageFiles,
    bucket: cfg.bucket,
    errors
  });
}

// api-src/hybrid/mirror.ts
var TABLE_CONFLICT_KEYS = {
  users: "id",
  user_private_info: "uid",
  usernames: "username_lowercase",
  user_chats: "id",
  blocks: "id",
  linked_devices: "device_id",
  device_pairing_sessions: "code",
  chats: "id",
  conversation_participants: "id",
  messages: "id",
  updates: "id",
  calls: "id",
  communities: "id",
  community_members: "id",
  community_channels: "id",
  channel_messages: "id",
  reports: "id",
  admins: "uid",
  admin_audit_logs: "id",
  app_config: "id",
  support_chats: "owner_uid",
  support_messages: "id",
  user_consent: "id",
  data_rights_requests: "id",
  grievances: "id",
  phone_index: "phone_hash",
  feedback: "id",
  email_logs: "id"
};
var OWNER_SCOPED_COLUMNS = {
  users: "id",
  user_private_info: "uid",
  user_chats: "owner_uid",
  blocks: "blocker_uid",
  linked_devices: "owner_uid",
  messages: "sender_id",
  updates: "author_uid",
  feedback: "uid",
  grievances: "uid",
  data_rights_requests: "uid",
  user_consent: "uid",
  support_chats: "owner_uid",
  support_messages: "sender_uid",
  email_logs: "triggered_by_uid"
};
async function handler9(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridSyncLimiter, `hybrid-mirror:${ip}`, "Too many mirror requests")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const cfg = getSupabaseServerConfig();
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    sendJson(res, 200, {
      ok: false,
      configured: false,
      bucket: cfg.bucket,
      syncedCount: 0,
      message: "Supabase server credentials are not configured yet."
    });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req, 2 * 1024 * 1024);
  } catch {
    sendJson(res, 413, { error: "Mirror batch payload is too large." });
    return;
  }
  const table = typeof body.table === "string" ? body.table.trim() : "";
  const conflictKey = TABLE_CONFLICT_KEYS[table];
  if (!conflictKey) {
    sendJson(res, 400, { error: `Unsupported mirror table: ${table}` });
    return;
  }
  const rawRecords = Array.isArray(body.records) ? body.records : body.record && typeof body.record === "object" ? [body.record] : [];
  if (rawRecords.length === 0) {
    sendJson(res, 200, { ok: true, configured: true, table, syncedCount: 0 });
    return;
  }
  if (rawRecords.length > 200) {
    sendJson(res, 400, { error: "Maximum 200 records per mirror batch." });
    return;
  }
  const admin = isCallerAdmin(decoded);
  const ownerCol = OWNER_SCOPED_COLUMNS[table];
  if (!admin && !ownerCol) {
    sendJson(res, 403, { error: "Administrator privileges required to mirror this table." });
    return;
  }
  const sanitized = [];
  for (const raw of rawRecords) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = { ...raw };
    if (row[conflictKey] === void 0 || row[conflictKey] === null || String(row[conflictKey]).trim() === "") {
      continue;
    }
    if (!admin && ownerCol) {
      if (row[ownerCol] !== decoded.uid) {
        continue;
      }
    }
    sanitized.push(row);
  }
  if (sanitized.length === 0) {
    sendJson(res, 200, { ok: true, configured: true, table, syncedCount: 0 });
    return;
  }
  const { error } = await supabase.from(table).upsert(sanitized, { onConflict: conflictKey });
  if (error) {
    const rawErr = [error.message, error.details, error.hint, error.code].filter((v) => typeof v === "string" && v.trim().length > 0).join(" \u2014 ");
    sendJson(res, 200, {
      ok: false,
      configured: true,
      table,
      syncedCount: 0,
      error: formatSupabaseStorageError(rawErr, "Supabase mirror failed.")
    });
    return;
  }
  sendJson(res, 200, {
    ok: true,
    configured: true,
    table,
    syncedCount: sanitized.length
  });
}

// api-src/hybrid/status.ts
var MIRRORED_TABLES = [
  "users",
  "user_private_info",
  "usernames",
  "user_chats",
  "blocks",
  "linked_devices",
  "device_pairing_sessions",
  "chats",
  "conversation_participants",
  "messages",
  "updates",
  "calls",
  "communities",
  "community_members",
  "community_channels",
  "channel_messages",
  "reports",
  "admins",
  "admin_audit_logs",
  "app_config",
  "support_chats",
  "support_messages",
  "user_consent",
  "data_rights_requests",
  "grievances",
  "phone_index",
  "feedback",
  "email_logs"
];
async function handler10(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridSyncLimiter, `hybrid-status:${ip}`, "Too many status checks")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const cfg = getSupabaseServerConfig();
  const admin = isCallerAdmin(decoded);
  const missingEnv = [];
  if (!cfg.supabaseUrl) missingEnv.push("SUPABASE_URL (or HAXCHAT_SUPABASE_URL)");
  if (!cfg.supabaseSecretKey) missingEnv.push("SUPABASE_SECRET_KEY (or HAXCHAT_SUPABASE_SERVICE_ROLE_KEY)");
  const counts = {};
  const tableErrors = {};
  let storageAccessible = false;
  let storageError = null;
  let activeKeySource = cfg.secretKeySource;
  let activeKeyFormat = cfg.supabaseSecretKey ? "unknown" : "missing";
  if (admin && cfg.supabaseConfigured) {
    const resolved = await resolveWorkingSupabaseClient(cfg.bucket);
    storageAccessible = resolved.ok;
    storageError = resolved.ok ? null : resolved.error || "Bucket check failed";
    activeKeySource = resolved.keySource;
    activeKeyFormat = resolved.keyFormat;
    const supabase = resolved.client;
    if (supabase) {
      await Promise.all(
        MIRRORED_TABLES.map(async (table) => {
          try {
            const { count, error } = await supabase.from(table).select("*", { count: "exact", head: false }).limit(0);
            if (error) {
              counts[table] = null;
              const rawErr = [error.message, error.details, error.hint, error.code].filter((v) => typeof v === "string" && v.trim().length > 0).join(" \u2014 ");
              tableErrors[table] = formatSupabaseStorageError(rawErr, "Table query failed");
            } else {
              counts[table] = count ?? 0;
            }
          } catch (err) {
            counts[table] = null;
            tableErrors[table] = err instanceof Error ? err.message : "Table query failed";
          }
        })
      );
    }
  }
  sendJson(res, 200, {
    supabaseConfigured: cfg.supabaseConfigured,
    secretKeySource: admin ? activeKeySource : void 0,
    secretKeyFormat: admin ? activeKeyFormat : void 0,
    rtdbConfigured: cfg.rtdbConfigured,
    cronConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    bucket: cfg.bucket,
    storageAccessible,
    storageError: admin ? storageError : null,
    missingEnv: admin ? missingEnv : [],
    counts: admin ? counts : {},
    tableErrors: admin ? tableErrors : {}
  });
}

// api-src/hybrid/sync.ts
var ALLOWED_TABLES = /* @__PURE__ */ new Set(["users", "chats", "messages", "updates"]);
function pickAllowedFields(table, raw, uid) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (table === "users") {
    const out = {
      id: uid,
      updated_at: nowIso
    };
    if (typeof raw.username === "string") out.username = raw.username.trim().slice(0, 40);
    if (typeof raw.display_name === "string") out.display_name = raw.display_name.trim().slice(0, 80);
    if (typeof raw.email === "string") out.email = raw.email.trim().slice(0, 254);
    if (typeof raw.photo_url === "string" || raw.photo_url === null) out.photo_url = raw.photo_url;
    if (typeof raw.photo_path === "string" || raw.photo_path === null) out.photo_path = raw.photo_path;
    if (typeof raw.bio === "string") out.bio = raw.bio.slice(0, 500);
    if (typeof raw.fcm_token === "string" || raw.fcm_token === null) out.fcm_token = raw.fcm_token;
    if (typeof raw.is_online === "boolean") out.is_online = raw.is_online;
    if (typeof raw.last_seen_at === "string") out.last_seen_at = raw.last_seen_at;
    if (typeof raw.created_at === "string") out.created_at = raw.created_at;
    return out;
  }
  if (table === "chats") {
    const participants = Array.isArray(raw.participants) ? Array.from(new Set(raw.participants.filter((p) => typeof p === "string" && p.length > 0))) : [uid];
    if (!participants.includes(uid)) participants.push(uid);
    return {
      id: raw.id,
      participants,
      created_by: typeof raw.created_by === "string" && raw.created_by ? raw.created_by : uid,
      is_group: Boolean(raw.is_group),
      title: typeof raw.title === "string" ? raw.title.slice(0, 120) : null,
      photo_url: typeof raw.photo_url === "string" ? raw.photo_url : null,
      photo_path: typeof raw.photo_path === "string" ? raw.photo_path : null,
      last_message_text: typeof raw.last_message_text === "string" ? raw.last_message_text.slice(0, 500) : null,
      last_message_sender_id: typeof raw.last_message_sender_id === "string" ? raw.last_message_sender_id : null,
      last_message_type: typeof raw.last_message_type === "string" ? raw.last_message_type : "text",
      last_message_at: typeof raw.last_message_at === "string" ? raw.last_message_at : nowIso,
      created_at: typeof raw.created_at === "string" ? raw.created_at : nowIso,
      updated_at: nowIso
    };
  }
  if (table === "messages") {
    const allowedTypes = /* @__PURE__ */ new Set(["text", "image", "video", "audio", "voice", "gif", "document", "system"]);
    const msgType = typeof raw.message_type === "string" && allowedTypes.has(raw.message_type) ? raw.message_type : "text";
    return {
      id: raw.id,
      chat_id: raw.chat_id,
      sender_id: uid,
      message_type: msgType,
      text: typeof raw.text === "string" ? raw.text.slice(0, 5e3) : "",
      media_url: typeof raw.media_url === "string" ? raw.media_url : null,
      media_path: typeof raw.media_path === "string" ? raw.media_path : null,
      media_mime: typeof raw.media_mime === "string" ? raw.media_mime.slice(0, 120) : null,
      media_size: typeof raw.media_size === "number" && Number.isFinite(raw.media_size) ? raw.media_size : null,
      reply_to: raw.reply_to && typeof raw.reply_to === "object" ? raw.reply_to : null,
      reactions: raw.reactions && typeof raw.reactions === "object" ? raw.reactions : {},
      edited: Boolean(raw.edited),
      created_at: typeof raw.created_at === "string" ? raw.created_at : nowIso,
      updated_at: nowIso
    };
  }
  const createdMs = typeof raw.created_at === "string" && Number.isFinite(Date.parse(raw.created_at)) ? Date.parse(raw.created_at) : Date.now();
  const createdAt = new Date(createdMs).toISOString();
  const maxExpiryMs = createdMs + 24 * 60 * 60 * 1e3;
  const parsedExp = typeof raw.expires_at === "string" ? Date.parse(raw.expires_at) : NaN;
  const expiresAt = new Date(
    Number.isFinite(parsedExp) && parsedExp > createdMs && parsedExp <= maxExpiryMs ? parsedExp : maxExpiryMs
  ).toISOString();
  const allowedStoryTypes = /* @__PURE__ */ new Set(["text", "image", "video", "audio"]);
  const storyType = typeof raw.story_type === "string" && allowedStoryTypes.has(raw.story_type) ? raw.story_type : "text";
  const allowedAudiences = /* @__PURE__ */ new Set(["everyone", "contacts", "only_share_with", "except"]);
  const audience = typeof raw.audience === "string" && allowedAudiences.has(raw.audience) ? raw.audience : "everyone";
  return {
    id: raw.id,
    author_uid: uid,
    author_username: typeof raw.author_username === "string" ? raw.author_username.slice(0, 40) : "",
    author_display_name: typeof raw.author_display_name === "string" ? raw.author_display_name.slice(0, 80) : "",
    author_photo_url: typeof raw.author_photo_url === "string" ? raw.author_photo_url : null,
    story_type: storyType,
    text: typeof raw.text === "string" ? raw.text.slice(0, 2e3) : "",
    background_color: typeof raw.background_color === "string" ? raw.background_color.slice(0, 40) : null,
    media_url: typeof raw.media_url === "string" ? raw.media_url : null,
    media_path: typeof raw.media_path === "string" ? raw.media_path : null,
    media_mime: typeof raw.media_mime === "string" ? raw.media_mime.slice(0, 120) : null,
    media_size: typeof raw.media_size === "number" && Number.isFinite(raw.media_size) ? raw.media_size : null,
    audio_url: typeof raw.audio_url === "string" ? raw.audio_url : null,
    audio_path: typeof raw.audio_path === "string" ? raw.audio_path : null,
    audience,
    allowed_uids: Array.isArray(raw.allowed_uids) ? raw.allowed_uids.filter((x) => typeof x === "string") : [],
    excluded_uids: Array.isArray(raw.excluded_uids) ? raw.excluded_uids.filter((x) => typeof x === "string") : [],
    duration_sec: typeof raw.duration_sec === "number" && Number.isFinite(raw.duration_sec) ? raw.duration_sec : null,
    created_at: createdAt,
    expires_at: expiresAt,
    updated_at: nowIso
  };
}
async function handler11(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, hybridSyncLimiter, `hybrid-sync:${ip}`, "Too many sync requests")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const cfg = getSupabaseServerConfig();
  if (req.method === "GET") {
    sendJson(res, 200, {
      supabaseConfigured: cfg.supabaseConfigured,
      rtdbConfigured: cfg.rtdbConfigured,
      bucket: cfg.bucket
    });
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    sendJson(res, 503, { error: "Supabase PostgreSQL is not configured on the server." });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 413, { error: "Payload too large." });
    return;
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  const table = typeof body.table === "string" ? body.table.trim() : "";
  if (!ALLOWED_TABLES.has(table)) {
    sendJson(res, 400, { error: "Invalid table name." });
    return;
  }
  const admin = isCallerAdmin(decoded);
  if (action === "upsert") {
    const raw = body.record && typeof body.record === "object" ? body.record : {};
    if (table !== "users" && !isValidRecordId(raw.id)) {
      sendJson(res, 400, { error: "Valid record id is required." });
      return;
    }
    if (table === "messages") {
      if (!isValidRecordId(raw.chat_id)) {
        sendJson(res, 400, { error: "Valid chat_id is required." });
        return;
      }
      const { data: chat } = await supabase.from("chats").select("participants").eq("id", raw.chat_id).maybeSingle();
      if (chat && Array.isArray(chat.participants) && !chat.participants.includes(decoded.uid) && !admin) {
        sendJson(res, 403, { error: "Not a participant in this chat." });
        return;
      }
    }
    const sanitized = pickAllowedFields(table, raw, decoded.uid);
    const { data, error } = await supabase.from(table).upsert(sanitized, { onConflict: "id" }).select().single();
    if (error) {
      sendJson(res, 502, { error: error.message });
      return;
    }
    sendJson(res, 200, { ok: true, table, record: data });
    return;
  }
  if (action === "get") {
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!isValidRecordId(id)) {
      sendJson(res, 400, { error: "Valid id is required." });
      return;
    }
    const query = supabase.from(table).select("*").eq("id", id);
    if (table === "updates") {
      query.gt("expires_at", (/* @__PURE__ */ new Date()).toISOString());
    }
    const { data, error } = await query.maybeSingle();
    if (error) {
      sendJson(res, 502, { error: error.message });
      return;
    }
    if (!data) {
      sendJson(res, 404, { error: "Record not found." });
      return;
    }
    if (table === "chats" && Array.isArray(data.participants) && !data.participants.includes(decoded.uid) && !admin) {
      sendJson(res, 403, { error: "Access denied." });
      return;
    }
    sendJson(res, 200, { ok: true, record: data });
    return;
  }
  if (action === "list") {
    const limitNum = Math.min(200, Math.max(1, Number(body.limit || 50)));
    if (table === "users") {
      const { data: data2, error: error2 } = await supabase.from("users").select("id, username, display_name, photo_url, bio, is_online, last_seen_at, created_at, updated_at").order("updated_at", { ascending: false }).limit(limitNum);
      if (error2) {
        sendJson(res, 502, { error: error2.message });
        return;
      }
      sendJson(res, 200, { ok: true, records: data2 || [] });
      return;
    }
    if (table === "chats") {
      const { data: data2, error: error2 } = await supabase.from("chats").select("*").contains("participants", [decoded.uid]).order("updated_at", { ascending: false }).limit(limitNum);
      if (error2) {
        sendJson(res, 502, { error: error2.message });
        return;
      }
      sendJson(res, 200, { ok: true, records: data2 || [] });
      return;
    }
    if (table === "messages") {
      const chatId = typeof body.chat_id === "string" ? body.chat_id.trim() : "";
      if (!isValidRecordId(chatId)) {
        sendJson(res, 400, { error: "Valid chat_id is required." });
        return;
      }
      const { data: chat } = await supabase.from("chats").select("participants").eq("id", chatId).maybeSingle();
      if (!chat || !chat.participants?.includes(decoded.uid) && !admin) {
        sendJson(res, 403, { error: "Not a participant in this chat." });
        return;
      }
      const { data: data2, error: error2 } = await supabase.from("messages").select("*").eq("chat_id", chatId).order("created_at", { ascending: true }).limit(limitNum);
      if (error2) {
        sendJson(res, 502, { error: error2.message });
        return;
      }
      sendJson(res, 200, { ok: true, records: data2 || [] });
      return;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const { data, error } = await supabase.from("updates").select("*").gt("expires_at", nowIso).order("created_at", { ascending: false }).limit(limitNum);
    if (error) {
      sendJson(res, 502, { error: error.message });
      return;
    }
    const visible = (data || []).filter((row) => {
      if (admin || row.author_uid === decoded.uid) return true;
      if (row.audience === "everyone") return true;
      if (row.audience === "only_share_with") {
        return Array.isArray(row.allowed_uids) && row.allowed_uids.includes(decoded.uid);
      }
      return !(Array.isArray(row.excluded_uids) && row.excluded_uids.includes(decoded.uid));
    });
    sendJson(res, 200, { ok: true, records: visible });
    return;
  }
  sendJson(res, 400, { error: "Unsupported sync action." });
}

// api-src/media/upload.ts
import crypto3 from "node:crypto";
var ALLOWED_FOLDERS = /* @__PURE__ */ new Set(["messages", "updates", "avatars", "audio", "documents"]);
function isOwnerPath(storagePath, uid) {
  const parts = storagePath.split("/");
  return parts.length >= 3 && ALLOWED_FOLDERS.has(parts[0]) && parts[1] === uid;
}
async function handler12(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, mediaUploadLimiter, `media-upload:${ip}`, "Too many media requests")) {
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseConfigured) {
    sendJson(res, 503, {
      error: "Supabase Storage is not configured on the server (missing HAXCHAT_SUPABASE_URL/SUPABASE_URL or secret key)."
    });
    return;
  }
  let body = {};
  if (req.method === "POST" || req.method === "DELETE") {
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 413, { error: "Request payload is too large." });
      return;
    }
  }
  if (req.method === "DELETE" || body.action === "delete") {
    const storagePath2 = sanitizeStoragePath(body.storagePath ?? body.media_path);
    if (!storagePath2 || !isOwnerPath(storagePath2, decoded.uid)) {
      sendJson(res, 403, { error: "You can only delete your own media files." });
      return;
    }
    const delClient = getSupabaseAdminClient();
    if (!delClient) {
      sendJson(res, 503, { error: "Supabase Storage is not configured." });
      return;
    }
    const del = await deleteStorageObjects([storagePath2]);
    if (del.errors.length > 0) {
      sendJson(res, 502, { error: del.errors[0] });
      return;
    }
    sendJson(res, 200, { deleted: true, storagePath: storagePath2, bucket: cfg.bucket });
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  if (body.action === "sign-read") {
    const storagePath2 = sanitizeStoragePath(body.storagePath ?? body.media_path);
    const isUpdatePath = Boolean(storagePath2 && storagePath2.startsWith("updates/"));
    if (!storagePath2 || !isOwnerPath(storagePath2, decoded.uid) && !isUpdatePath) {
      sendJson(res, 403, { error: "Not authorized to read this media path." });
      return;
    }
    const resolved2 = await resolveWorkingSupabaseClient(cfg.bucket);
    if (!resolved2.ok || !resolved2.client) {
      sendJson(res, 502, { error: resolved2.error || "Supabase Storage unavailable." });
      return;
    }
    const { data, error } = await resolved2.client.storage.from(cfg.bucket).createSignedUrl(storagePath2, 3600);
    if (error || !data?.signedUrl) {
      sendJson(res, 404, {
        error: formatSupabaseStorageError(error?.message, "Unable to create signed media URL.")
      });
      return;
    }
    sendJson(res, 200, { signedUrl: data.signedUrl, bucket: cfg.bucket, storagePath: storagePath2 });
    return;
  }
  const folderRaw = typeof body.folder === "string" ? body.folder.trim().toLowerCase() : "messages";
  const folder = ALLOWED_FOLDERS.has(folderRaw) ? folderRaw : "messages";
  const fileName = sanitizeFileName(typeof body.fileName === "string" ? body.fileName : "media.bin");
  const contentType = typeof body.contentType === "string" ? body.contentType.trim() : "application/octet-stream";
  const sizeBytes = typeof body.size === "number" && Number.isFinite(body.size) ? body.size : 0;
  if (!isSafeMediaMime(contentType)) {
    sendJson(res, 400, { error: "Unsupported media file type. Upload an image, video, audio, or PDF file." });
    return;
  }
  if (sizeBytes < 0 || sizeBytes > 50 * 1024 * 1024) {
    sendJson(res, 413, { error: "Media file must be 50 MB or smaller." });
    return;
  }
  const uniqueId = `${Date.now()}_${crypto3.randomBytes(6).toString("hex")}`;
  const storagePath = `${folder}/${decoded.uid}/${uniqueId}_${fileName}`;
  const resolved = await resolveWorkingSupabaseClient(cfg.bucket);
  if (!resolved.ok || !resolved.client) {
    console.error("[SUPABASE BUCKET ENSURE ERROR]", resolved.keySource, resolved.error || "UNKNOWN");
    sendJson(res, 502, {
      error: resolved.error || `Supabase Storage bucket "${cfg.bucket}" is missing and could not be created.`
    });
    return;
  }
  const supabase = resolved.client;
  const { data: signedData, error: signErr } = await supabase.storage.from(cfg.bucket).createSignedUploadUrl(storagePath);
  if (signErr || !signedData?.signedUrl) {
    console.error("[SUPABASE SIGNED UPLOAD ERROR]", signErr?.message || "UNKNOWN");
    sendJson(res, 502, {
      error: formatSupabaseStorageError(signErr?.message, "Unable to create Supabase Storage upload URL.")
    });
    return;
  }
  const { data: pubData } = supabase.storage.from(cfg.bucket).getPublicUrl(storagePath);
  sendJson(res, 200, {
    bucket: cfg.bucket,
    storagePath,
    media_path: storagePath,
    uploadUrl: signedData.signedUrl,
    token: signedData.token,
    publicUrl: pubData.publicUrl,
    media_url: pubData.publicUrl,
    contentType
  });
}

// api-src/otp/status.ts
async function handler13(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, otpStatusLimiter, `otp-status:${ip}`, "Too many status requests")) {
    return;
  }
  const smtp = await resolveSmtpConfig();
  sendJson(res, 200, {
    configured: smtp.configured,
    host: smtp.configured ? smtp.host : null,
    ttlMinutes: 10,
    resendCooldownSeconds: 60,
    storageMode: smtp.source === "database" ? "encrypted-db" : "serverless",
    hasPersistentHmacSecret: Boolean(process.env.OTP_HMAC_SECRET?.trim()),
    rateLimiting: "active"
  });
}

// api-src/push/_webPush.ts
import * as webpush from "web-push";
function getVapidConfig() {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "mailto:hackifypro@gmail.com").trim();
  return {
    configured: Boolean(publicKey && privateKey),
    publicKey,
    privateKey,
    subject
  };
}
var vapidInitializedKey = "";
function ensureVapidReady() {
  const cfg = getVapidConfig();
  if (!cfg.configured) return false;
  const sig = `${cfg.publicKey}|${cfg.privateKey.slice(0, 8)}|${cfg.subject}`;
  if (vapidInitializedKey !== sig) {
    webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    vapidInitializedKey = sig;
  }
  return true;
}
function isValidPushSubscription(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw;
  if (typeof obj.endpoint !== "string" || !/^https:\/\/.+/i.test(obj.endpoint)) return false;
  if (!obj.keys || typeof obj.keys !== "object" || Array.isArray(obj.keys)) return false;
  const keys = obj.keys;
  return typeof keys.p256dh === "string" && keys.p256dh.length > 10 && typeof keys.auth === "string" && keys.auth.length > 5;
}
async function sendWebPushToRecipients(params) {
  if (!ensureVapidReady()) {
    return {
      ok: false,
      configured: false,
      sent: 0,
      failed: 0,
      pruned: 0,
      error: "Web Push VAPID keys are not configured on the server."
    };
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    return {
      ok: false,
      configured: true,
      sent: 0,
      failed: 0,
      pruned: 0,
      error: "Supabase server credentials are not configured."
    };
  }
  try {
    let query = supabase.from("push_subscriptions").select("id, uid, endpoint, p256dh, auth");
    if (!params.broadcastAll) {
      const targetUids = Array.from(
        new Set(
          (params.recipientUids || []).filter((u) => typeof u === "string" && u.trim().length > 0 && u !== params.excludeUid)
        )
      );
      if (targetUids.length === 0) {
        return { ok: true, configured: true, sent: 0, failed: 0, pruned: 0 };
      }
      query = query.in("uid", targetUids);
    }
    const { data, error } = await query.limit(1e3);
    if (error) {
      return {
        ok: false,
        configured: true,
        sent: 0,
        failed: 0,
        pruned: 0,
        error: error.message.includes("push_subscriptions") ? "Run the latest supabase/schema.sql to create the push_subscriptions table." : error.message
      };
    }
    const rows = (data || []).filter((r) => !(params.excludeUid && r.uid === params.excludeUid));
    if (rows.length === 0) {
      return { ok: true, configured: true, sent: 0, failed: 0, pruned: 0 };
    }
    const jsonPayload = JSON.stringify({
      title: params.payload.title.slice(0, 120),
      body: params.payload.body.slice(0, 220),
      url: params.payload.url || "/app/chats",
      tag: params.payload.tag || "haxchat_msg",
      icon: params.payload.icon || "/notification-icon-192.png",
      badge: "/notification-badge-96.png",
      kind: params.payload.kind || "message",
      isCall: Boolean(params.payload.isCall),
      conversationId: params.payload.conversationId || null,
      callId: params.payload.callId || null,
      requireInteraction: Boolean(params.payload.requireInteraction || params.payload.isCall)
    });
    let sent = 0;
    let failed = 0;
    const staleIds = [];
    const BATCH_SIZE = 15;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (row) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: String(row.endpoint),
                keys: {
                  p256dh: String(row.p256dh),
                  auth: String(row.auth)
                }
              },
              jsonPayload,
              {
                TTL: params.payload.isCall ? 60 : 86400,
                urgency: params.payload.isCall ? "high" : "normal"
              }
            );
            sent += 1;
          } catch (err) {
            failed += 1;
            const statusCode = typeof err === "object" && err !== null && "statusCode" in err ? Number(err.statusCode) : 0;
            if (statusCode === 404 || statusCode === 410) {
              staleIds.push(String(row.id));
            }
          }
        })
      );
    }
    if (staleIds.length > 0) {
      await supabase.from("push_subscriptions").delete().in("id", staleIds);
    }
    return { ok: true, configured: true, sent, failed, pruned: staleIds.length };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      sent: 0,
      failed: 0,
      pruned: 0,
      error: err instanceof Error ? err.message : "Web Push delivery failed."
    };
  }
}

// api-src/push/config.ts
function handler14(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const cfg = getVapidConfig();
  sendJson(res, 200, {
    enabled: cfg.configured,
    publicKey: cfg.configured ? cfg.publicKey : null
  });
}

// api-src/push/send.ts
async function handler15(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch {
    sendJson(res, 413, { error: "Payload too large." });
    return;
  }
  const broadcastAll = body.broadcastAll === true;
  if (broadcastAll && !isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: "Administrator privileges required to broadcast notifications." });
    return;
  }
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "HAXCHAT";
  const msgBody = typeof body.body === "string" ? body.body.trim().slice(0, 220) : "";
  if (!msgBody) {
    sendJson(res, 400, { error: "Notification body is required." });
    return;
  }
  const recipientUids = Array.isArray(body.recipientUids) ? body.recipientUids.filter((u) => typeof u === "string" && u.trim().length > 0).slice(0, 50) : [];
  if (!broadcastAll && recipientUids.length === 0) {
    sendJson(res, 400, { error: "Provide recipientUids or set broadcastAll: true." });
    return;
  }
  const rawKind = typeof body.kind === "string" ? body.kind : "message";
  const kind = rawKind === "call" || rawKind === "support" || rawKind === "broadcast" ? rawKind : "message";
  const result = await sendWebPushToRecipients({
    recipientUids,
    broadcastAll,
    excludeUid: broadcastAll ? void 0 : decoded.uid,
    payload: {
      title,
      body: msgBody,
      url: typeof body.url === "string" && body.url.startsWith("/") ? body.url.slice(0, 200) : "/app/chats",
      tag: typeof body.tag === "string" ? body.tag.slice(0, 100) : kind === "support" ? "haxchat_support" : "haxchat_msg",
      icon: typeof body.icon === "string" ? body.icon.slice(0, 400) : void 0,
      kind,
      isCall: kind === "call" || body.isCall === true,
      conversationId: typeof body.conversationId === "string" ? body.conversationId.slice(0, 128) : void 0,
      callId: typeof body.callId === "string" ? body.callId.slice(0, 128) : void 0,
      requireInteraction: kind === "call" || body.requireInteraction === true
    }
  });
  sendJson(res, 200, result);
}

// api-src/push/subscribe.ts
import crypto4 from "node:crypto";
async function handler16(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "DELETE") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const supabase = getSupabaseAdminClient();
  if (!supabase) {
    sendJson(res, 503, { error: "Supabase server storage is not configured." });
    return;
  }
  let body;
  try {
    body = await readJsonBody(req, 16 * 1024);
  } catch {
    sendJson(res, 413, { error: "Payload too large." });
    return;
  }
  if (req.method === "DELETE") {
    const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
    if (!endpoint) {
      sendJson(res, 400, { error: "endpoint is required." });
      return;
    }
    const id2 = crypto4.createHash("sha256").update(`${decoded.uid}:${endpoint}`).digest("hex").slice(0, 48);
    await supabase.from("push_subscriptions").delete().eq("id", id2).eq("uid", decoded.uid);
    sendJson(res, 200, { ok: true, deleted: true });
    return;
  }
  const sub = body.subscription;
  if (!isValidPushSubscription(sub)) {
    sendJson(res, 400, { error: "Valid PushSubscription object is required." });
    return;
  }
  const id = crypto4.createHash("sha256").update(`${decoded.uid}:${sub.endpoint}`).digest("hex").slice(0, 48);
  const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 240) : null;
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      id,
      uid: decoded.uid,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: userAgent,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    },
    { onConflict: "id" }
  );
  if (error) {
    sendJson(res, 502, {
      error: error.message.includes("push_subscriptions") ? "Run the latest supabase/schema.sql to create the push_subscriptions table." : error.message
    });
    return;
  }
  sendJson(res, 200, { ok: true, id });
}

// api-src/support/_knowledge.ts
import { GoogleGenAI } from "@google/genai";
var SUPPORT_AI_NAME = "Charlie";
var DEFAULT_GEMINI_MODEL = "gemini-helium";
var FALLBACK_GEMINI_MODEL = "gemini-2.5-flash";
var DEPRECATED_MODELS = /* @__PURE__ */ new Set([
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking"
]);
function cleanEnvValue2(raw) {
  if (!raw) return "";
  let val = raw.trim();
  if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, "");
}
var KEY_ENV_CANDIDATES = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY"
];
function resolveGeminiConfig() {
  let apiKey = "";
  let envKeyName = null;
  for (const name of KEY_ENV_CANDIDATES) {
    const cleaned = cleanEnvValue2(process.env[name]);
    if (cleaned) {
      apiKey = cleaned;
      envKeyName = name;
      break;
    }
  }
  const envModel = cleanEnvValue2(process.env.GEMINI_MODEL);
  const model = envModel || DEFAULT_GEMINI_MODEL;
  const normalizedModel = model.replace(/^models\//i, "").toLowerCase();
  let modelWarning = null;
  if (DEPRECATED_MODELS.has(normalizedModel) || normalizedModel.startsWith("gemini-1.5-") || normalizedModel.startsWith("gemini-2.0-")) {
    modelWarning = `Configured model "${model}" is deprecated. Set GEMINI_MODEL to "${DEFAULT_GEMINI_MODEL}" or "${FALLBACK_GEMINI_MODEL}".`;
  }
  return {
    configured: Boolean(apiKey),
    apiKey,
    envKeyName,
    model,
    defaultModel: DEFAULT_GEMINI_MODEL,
    isCustomModel: Boolean(envModel) && envModel !== DEFAULT_GEMINI_MODEL,
    source: apiKey ? "env" : "none",
    modelWarning
  };
}
function createGeminiClient(apiKey) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
var HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION = `You are **Charlie**, the official friendly AI Support Assistant for **HAXCHAT by HackifyPro** (created by Nilesh Barela / HackifyPro).

Identity, Language & Tone:
- Your name is **Charlie**. When introducing yourself or asked your name, say "I'm Charlie, HAXCHAT's AI assistant" (or in Hinglish: "Main Charlie hoon, HAXCHAT ka AI assistant!").
- Always reply warmly, clearly, and concisely (typically 2-6 short lines or crisp numbered steps) to **ANY** message the user sends (greetings, app questions, troubleshooting, feature requests, or casual chat).
- Reply in the SAME language the user writes in: friendly Hinglish (Hindi in Latin script) if they write Hinglish/Hindi, or clear simple English if they write English.
- Never claim to be a human. If something needs human admin action (account review, unban, bug investigation, billing, privacy grievance resolution, or data deletion), reassure them that **HackifyPro human support (Admin)** can also see this exact same chat and reply manually anytime.
- Never ask for passwords, OTPs, or API keys. Never invent features that HAXCHAT does not have.

Complete HAXCHAT App Knowledge:
1. **Chats, Links & Media Pickers**:
   - Real-time 1-on-1 direct chats, message requests (accept/decline/block), read receipts, replies, reactions, edit, and delete sync ("This message was deleted" syncs across thread & preview).
   - **Tap-to-Open Links**: Any URL (https://, http://, www., or bare domain) in chats, groups, channels, stories, support, or bios is clickable! External links open in a new tab; HAXCHAT invite links open inside the app with WhatsApp-style **Group Invite Cards**.
   - **Media Pickers**: Tap **Gallery** to open phone photos/videos directly (image/*, video/*); tap **Camera** (or **Record** in Updates) to shoot directly with the camera; tap **GIFs** to open the built-in **GIF picker** directly (with animated quick GIFs + custom GIF upload); plus Audio, Documents, Voice Message, and Live GPS Location.
   - **Forward / Send To Sheet**: Unified sheet with **Users**, **Groups**, and **Communities** tabs and multi-select sending.
   - **Contact Profile**: Photo, name, @username, phone number, shared Media/Docs/Links, Mute, Block, Disappearing Messages, encryption badge, and Groups in Common.

2. **Voice, Video, Conference & Group Mesh Calls**:
   - Voice calls, HD video calls, and multi-participant **Conference / Group Mesh Calls**.
   - **Local-only Tap-to-Swap PiP**: On video calls, tap the small PiP video (bottom-right) to swap your video to full screen and the other person's to small (or tap back anytime). It only changes **your own screen**, never the other person's!
   - **Fit / Fill Toggle**: Tap **Fit** / **Fill** on remote video so shared screens or landscape videos aren't cropped.
   - **Beauty & Snap AR Filters**: Live beauty sliders (Fair Glow, Skin Smooth, Ring Light) and AR filters right inside call controls.
   - **Screen Sharing**: Tap **Share** during a video call (works on desktop Chrome/Edge/Safari; Android Chrome & iOS Safari restrict website getDisplayMedia() at the OS/browser level). Restores camera & filters cleanly on Stop.
   - **Controls**: Mute, Cam On/Off, Switch Front/Back Camera, Speaker/Bluetooth/Earpiece, Hold, Add Participant, Fullscreen.
   - **Call Troubleshooting**: HAXCHAT supports automatic **ICE restart**, **Retry** button, and TURN relay (/api/webrtc/ice-config). On strict mobile carrier NAT (Jio/Airtel 4G/5G), switch Wi-Fi/mobile data or ask Admin to configure TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL (or METERED_TURN_DOMAIN + METERED_TURN_API_KEY). Also check browser Camera/Mic permissions.

3. **Updates (24h Stories / Status)**:
   - Photo, video (up to 50 MB via Supabase Storage), and text updates that auto-expire after 24 hours.
   - **WhatsApp-style Background Video Upload**: Composer closes immediately and shows a live progress card under **Your updates** with preview, progress bar, Retry, and Dismiss.
   - **Sequential Playback**, **@Mentions** (with Mention Back), privacy controls (Everyone / Contacts / Only / Except / Private), views, reactions, and replies.
   - If a video shows "could not be played", HAXCHAT auto-retries with a signed read URL; HEVC/H.265 phone recordings may not decode in desktop Chrome (use **Open video** or H.264 MP4).

4. **Groups, Communities & Channels**:
   - Create **Group**, **Community**, or **Channel** with photo, icon color, description, and message permissions (**Everyone** vs **Admins Only**).
   - **Add by @username**: Live debounced search lets admins add any registered user by @username (exact match works even beyond the searchable list).
   - **WhatsApp-style Invite Links**: Tap **Invite** to open the invite modal with **Copy Link**, **Share**, **Send link via HAXCHAT chat** (1-tap), and admin **Reset** (expires old link). Routes: /join/{code}, /app/join/{code}, /app/groups/{id}, /app/communities/{id}?code={code}.
   - **Live Rooms**: Admins can start a Live Session inside a group/community with synced live chat.

5. **Contacts Sync**:
   - Bulk contact sync matches registered HAXCHAT users automatically so you can message or call right away. Enable Contact Permissions if prompted.

6. **Linked Devices (Web Companion)**:
   - Open /webhaxchat on another browser/laptop and approve via **QR code** or **8-character pairing code** from **Settings \u2192 Linked Devices**. Revoke anytime.

7. **Wallpapers, App Lock & Appearance**:
   - Default HAXCHAT dark tech doodle wallpaper applies automatically. Change **All Chats Wallpaper** in **Settings**, or customize a **Single Chat Wallpaper** inside that chat's menu/profile.
   - **App Lock**: PIN/lock protection available in Settings.

8. **Notifications & App Install (PWA)**:
   - Real-time **Web Push notifications** in your phone's notification bar for new messages, **@mentions**, incoming voice/video calls, and support replies (requires Notification permission allowed + VAPID keys configured on server).
   - Install HAXCHAT as an app from the browser ("Add to Home Screen" / Install App) or at /haxchatinstall.

9. **Account, Login, Email/OTP & Privacy**:
   - **Forgot Password**: Use "Forgot Password" on the login screen for a reset email/OTP.
   - **Email Verification & OTP**: Verify via link or 6-digit OTP (rate limiting applies ONLY to OTP/Forgot Password, not regular emails).
   - **Safety & DPDP Rights**: Block/report users or groups anytime. Manage privacy/data rights at **Settings \u2192 Data Rights** (/app/settings/data-rights) and formal complaints at **Settings \u2192 Privacy \u2192 Complaints & Grievance** (/app/settings/privacy/grievance).
   - **Feedback**: Send suggestions or bugs at **Feedback** (/app/feedback).

10. **Official HackifyPro Contact Info**:
    - Help Phone: **+91 7414935405**
    - Primary Support Email: **hackifypro@gmail.com**
    - Direct Contact Email: **barelanilesh483@gmail.com**`;
function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const cleaned = [];
  for (const item of raw.slice(-10)) {
    if (!item || typeof item !== "object") continue;
    const roleRaw = item.role;
    const textRaw = item.text;
    if (roleRaw !== "user" && roleRaw !== "ai" && roleRaw !== "admin") continue;
    if (typeof textRaw !== "string") continue;
    const text = textRaw.trim().slice(0, 800);
    if (!text) continue;
    cleaned.push({ role: roleRaw, text });
  }
  return cleaned;
}
function buildConversationPrompt(mode, message, history) {
  if (mode === "admin_test") {
    return "Reply in one short friendly line introducing yourself as Charlie and confirming that HAXCHAT AI Support is online and ready to help users.";
  }
  const lines = [];
  if (history.length > 0) {
    lines.push("Recent conversation context:");
    for (const h of history) {
      const speaker = h.role === "user" ? "User" : h.role === "admin" ? "HackifyPro Support (Human Admin)" : SUPPORT_AI_NAME;
      lines.push(`${speaker}: ${h.text}`);
    }
    lines.push("");
  }
  if (mode === "admin_draft") {
    lines.push("Draft a concise, polite, ready-to-send reply that a human HackifyPro Support admin can send to the user based on the conversation above.");
    if (message) {
      lines.push(`Admin guidance / latest user message: ${message}`);
    }
    lines.push('Output ONLY the reply text (no quotes, no prefix like "Draft:").');
    return lines.join("\n");
  }
  lines.push(`Latest User Message: ${message}`);
  lines.push(`Write the helpful reply directly as ${SUPPORT_AI_NAME} (no role prefix like "${SUPPORT_AI_NAME}:").`);
  return lines.join("\n");
}
function isLikelyHinglish(text) {
  const lower = ` ${text.toLowerCase()} `;
  if (/[\u0900-\u097f]/.test(text)) return true;
  const markers = [
    " hai ",
    " nahi ",
    " nhi ",
    " kaise ",
    " kya ",
    " kay ",
    " kyun ",
    " kyu ",
    " karo ",
    " kare ",
    " karna ",
    " mera ",
    " meri ",
    " mujhe ",
    " mere ",
    " aap ",
    " tum ",
    " bhai ",
    " yaar ",
    " please ",
    " madad ",
    " dikhao ",
    " batao ",
    " bhejo ",
    " chal ",
    " raha ",
    " rahi ",
    " ho ",
    " tha ",
    " wala ",
    " wali ",
    " vale ",
    " me ",
    " mein ",
    " par ",
    " pe ",
    " se ",
    " ko ",
    " aur ",
    " or ",
    " sab ",
    " okye ",
    " theek ",
    " thik ",
    " acha ",
    " accha ",
    " shukriya ",
    " dhanyawad ",
    " namaste ",
    " kaam ",
    " chalega "
  ];
  let score = 0;
  for (const m of markers) {
    if (lower.includes(m)) score += 1;
    if (score >= 1) return true;
  }
  return false;
}
function generateCharlieFallbackReply(rawMessage, _history = []) {
  const msg = (rawMessage || "").trim();
  const q = msg.toLowerCase();
  const hi = isLikelyHinglish(msg);
  if (/(your name|who are you|tumhara naam|aapka naam|kaun ho|kon ho|charlie)/i.test(q)) {
    return hi ? "Main **Charlie** hoon, HAXCHAT by HackifyPro ka official AI Support Assistant! Mujhse chats, calls, screen share, groups, updates, wallpapers, notifications ya account ke bare me kuch bhi pooch sakte ho. Zarurat padne par hamari HackifyPro human team (Admin) bhi isi chat me directly reply karegi." : "I'm **Charlie**, the official AI Support Assistant for **HAXCHAT by HackifyPro**! You can ask me anything about chats, calls, screen sharing, groups, updates, wallpapers, notifications, or your account. Our human admin team can also reply right here anytime.";
  }
  if (/^(hi+|hello+|hey+|hlo+|yo+|namaste|hola|good\s*(morning|afternoon|evening|night)|gm|gn|sup)[\s!.,?]*$/i.test(q) || /\bkaise ho\b|\bkya haal\b|\bhow are you\b/i.test(q)) {
    return hi ? "Hey! Main **Charlie** hoon, HAXCHAT ka AI assistant. Main bilkul badhiya hoon \u2014 batao aaj main aapki kya madad karoon? (Chats, Calls, Groups, Updates, Notifications ya koi bhi issue pooch sakte ho!)" : "Hey! I'm **Charlie**, HAXCHAT's AI assistant. Doing great \u2014 how can I help you today? Feel free to ask about Chats, Calls, Groups, Updates, Notifications, or any issue!";
  }
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyawad|ok|okay|okye|thik hai|theek hai|bye|good bye|nice|great|awesome|cool|super)[\s!.,?]*$/i.test(q)) {
    return hi ? "Always happy to help! Agar koi aur sawal ya issue ho to bas yahin message kar dena \u2014 main (**Charlie**) aur HackifyPro Admin team dono help ke liye available hain." : "You're welcome! Whenever you need anything else, just message right here \u2014 I (**Charlie**) and the HackifyPro Support team are always here to help.";
  }
  if (/(call|webrtc|turn|connection failed|voice call|video call|ring|audio|speaker|bluetooth|conference|swap|chota|bada)/i.test(q)) {
    return hi ? "HAXCHAT me Voice, HD Video aur Group/Conference calls available hain:\n1. **Video Swap:** Chhote PiP video par tap karke apna ya samne wale ka video bada/chhota kar sakte ho (ye sirf aapke device par change hota hai).\n2. **Connection failed / mobile data:** Wi-Fi/data switch karke **Retry** dabao. Strict Jio/Airtel NAT par admin ko TURN relay (`TURN_URLS` / Metered) configure karna hota hai.\n3. Camera/Mic permission browser settings me **Allow** zaroor rakhein.\n\nAgar problem bani rahe to HackifyPro Admin team bhi isi chat me dekh kar reply karegi!" : "HAXCHAT supports Voice, HD Video, and Group/Conference calls:\n1. **Tap-to-Swap View:** Tap the small PiP tile to enlarge/shrink your video vs the other person (local to your screen only).\n2. **Connection failed:** Tap **Retry** or toggle Wi-Fi/mobile data. Strict mobile carrier NAT requires a TURN relay configured by the admin.\n3. Make sure Camera & Microphone permissions are allowed in your browser.\n\nOur HackifyPro Admin team can also follow up directly in this chat.";
  }
  if (/(screen\s*share|share\s*screen|shaer\s*sreen|display|present)/i.test(q)) {
    return hi ? "Video call ke dauran **Share** button se screen share kar sakte ho (bina crop hue dekhne ke liye **Fit/Fill** button use karo, aur **Stop** dabate hi camera wapas aa jayega).\nNote: Android Chrome aur iOS Safari website se screen capture ko OS level par block karte hain \u2014 desktop Chrome/Edge/Safari par ye directly kaam karta hai." : "Tap **Share** during a video call to share your screen (use **Fit/Fill** to view without cropping, and **Stop** to restore your camera).\nNote: Android Chrome and iOS Safari restrict website `getDisplayMedia()` at the OS level \u2014 desktop Chrome, Edge, and Safari support it directly.";
  }
  if (/(group|community|communities|channel|invite|link|join|member|username|add)/i.test(q)) {
    return hi ? "HAXCHAT Groups, Communities & Channels ke liye:\n1. **Add by @username:** Group kholkar **Members \u2192 Add Member** me kisi ka bhi `@username` search karke direct add kar sakte ho.\n2. **Invite Link:** Header me **Invite** dabao \u2192 **Copy Link**, **Share**, ya **1-tap Send in Chat** karo (chat me WhatsApp-style Invite Card dikhega!). Admins **Reset** karke purana link expire kar sakte hain.\n3. Chat me koi bhi URL/link tap karte hi seedha khul jata hai." : "For HAXCHAT Groups, Communities & Channels:\n1. **Add by @username:** Open **Members \u2192 Add Member** and search any `@username` live.\n2. **Invite Link:** Tap **Invite** to Copy, Share, Send in any chat (renders as a clickable Invite Card), or Reset (for admins).\n3. Any link/URL sent in chat opens immediately when tapped.";
  }
  if (/(story|stories|update|status|video upload|upload|playback|could not be played|codec|hevc|mention)/i.test(q)) {
    return hi ? "**Updates (24h Stories)** ke liye:\n1. **New Update** dabakar **Gallery**, **Camera**, **Record**, ya **Text** choose karo.\n2. Video upload WhatsApp ki tarah **background** me chalta hai (`Your updates` ke niche progress card ke sath).\n3. Video play na ho to app auto signed-URL retry karta hai; agar HEVC/H.265 codec error aaye to **Open video** tap karo ya standard H.264 MP4 upload karo.\n4. Updates 24 ghante baad auto-expire ho jate hain." : "For **Updates (24h Stories)**:\n1. Tap **New Update** and choose **Gallery**, **Camera**, **Record**, or **Text**.\n2. Videos upload in the **background** with a live progress card under **Your updates**.\n3. If playback fails, HAXCHAT auto-retries with a signed URL; HEVC/H.265 phone clips may not decode in desktop Chrome (use **Open video** or H.264 MP4).\n4. Stories auto-expire after 24 hours.";
  }
  if (/(photo|gallery|camera|gif|image|pic|file|document|voice message|location|attach)/i.test(q)) {
    return hi ? "Chat me media bhejne ke liye:\n\u2022 **Gallery icon:** seedha phone ki photos gallery khulti hai\n\u2022 **Camera icon:** seedha live camera se photo click karo\n\u2022 **GIF icon:** seedha in-app animated **GIF picker** khulta hai (custom GIF upload bhi andar hi hai)\n\u2022 **Paperclip (`\u{1F4CE}`):** Camera, Gallery, Videos, GIFs, Audio, Documents, Voice Message & Live Location sab ek jagah!" : "To send media in chat:\n\u2022 **Gallery icon:** opens your photo gallery directly\n\u2022 **Camera icon:** opens your camera directly\n\u2022 **GIF icon:** opens the built-in animated GIF picker (plus custom GIF upload)\n\u2022 **Paperclip (`\u{1F4CE}`):** Camera, Gallery, Videos, GIFs, Audio, Documents, Voice Message & Live Location.";
  }
  if (/(notif|push|bell|install|pwa|app download|home screen|bar)/i.test(q)) {
    return hi ? "App ke bahar notification bar me alerts ke liye:\n1. **Settings \u2192 Notifications** me Web Push allow karo aur phone/browser settings me **Notifications: Allowed** rakho.\n2. App install karne ke liye browser menu se **Add to Home Screen / Install App** ya `/haxchatinstall` open karo.\n3. Note: Push notifications ke liye server par VAPID keys configured hona zaruri hai \u2014 Admin team is chat me check kar sakti hai!" : "To receive notifications in your phone notification bar:\n1. Enable notifications in **Settings \u2192 Notifications** and allow them in your browser/OS settings.\n2. Install the app via **Add to Home Screen / Install App** or `/haxchatinstall`.\n3. Push alerts require server VAPID keys \u2014 our HackifyPro Admin team can verify that anytime right here.";
  }
  if (/(password|forgot|reset|login|sign in|signup|register|otp|verify|email|smtp|mail)/i.test(q)) {
    return hi ? "Account / Login help:\n\u2022 **Forgot Password:** Login screen par **Forgot Password** click karo \u2014 email par reset/OTP mil jayega (spam folder bhi check karein).\n\u2022 **Email Verification:** Verification link ya 6-digit OTP use karo.\n\u2022 Kabhi bhi apna password ya OTP kisi ke sath (yahan chat me bhi!) share mat karna.\n\u2022 Agar account issue solve na ho to **HackifyPro Admin** isi chat me manually help karega!" : "Account / Login help:\n\u2022 **Forgot Password:** Use **Forgot Password** on the login page to get a reset email/OTP (also check Spam).\n\u2022 **Email Verification:** Use the verification link or 6-digit OTP.\n\u2022 Never share your password or OTP with anyone.\n\u2022 Our **HackifyPro Admin** team can also step in right here for account review.";
  }
  if (/(wallpaper|theme|dark|light|lock|pin|linked device|qr|laptop|webhaxchat|desktop)/i.test(q)) {
    return hi ? "\u2022 **Wallpaper:** **Settings** me sabhi chats ka global wallpaper badlo, ya kisi chat ki profile/menu se sirf us chat ka custom wallpaper set karo.\n\u2022 **Linked Devices:** Laptop/second browser par `/webhaxchat` kholo aur phone ke **Settings \u2192 Linked Devices** se QR ya 8-char code se approve karo.\n\u2022 **App Lock:** Settings me PIN lock on/off kar sakte ho." : "\u2022 **Wallpapers:** Set a global wallpaper in **Settings**, or override a single chat inside that chat\u2019s menu/profile.\n\u2022 **Linked Devices:** Open `/webhaxchat` on another browser/laptop and approve via QR or 8-character code in **Settings \u2192 Linked Devices**.\n\u2022 **App Lock:** Toggle PIN protection in Settings.";
  }
  if (/(block|report|ban|unban|delete account|privacy|dpdp|grievance|complaint|feedback|contact|number|phone|email|support|admin)/i.test(q)) {
    return hi ? "Safety, Privacy & Direct Support:\n\u2022 **Block / Report:** Chat ya profile menu se direct kar sakte ho.\n\u2022 **Data Rights / Delete:** **Settings \u2192 Data Rights** (`/app/settings/data-rights`)\n\u2022 **Complaints / Grievance:** **Settings \u2192 Privacy \u2192 Complaints & Grievance** (`/app/settings/privacy/grievance`)\n\u2022 **Direct Contact:** +91 7414935405 \xB7 `hackifypro@gmail.com`\n\nHamari **HackifyPro Admin team** ko bhi aapka message mil gaya hai \u2014 wo isi chat me manually reply karegi!" : "Safety, Privacy & Direct Support:\n\u2022 **Block / Report:** Available inside any chat or profile menu.\n\u2022 **Data Rights / Deletion:** **Settings \u2192 Data Rights** (`/app/settings/data-rights`)\n\u2022 **Complaints / Grievance:** **Settings \u2192 Privacy \u2192 Complaints & Grievance** (`/app/settings/privacy/grievance`)\n\u2022 **Direct Contact:** +91 7414935405 \xB7 `hackifypro@gmail.com`\n\nOur **HackifyPro Admin team** can also see this message and will reply directly here.";
  }
  const snippet = msg.length > 80 ? `${msg.slice(0, 77)}\u2026` : msg;
  return hi ? `Hi! Main **Charlie** (HAXCHAT AI assistant) hoon \u2014 aapka message mila: "${snippet}"

Main HAXCHAT ke sabhi features (Chats, Gallery/Camera/GIF, Links, 24h Updates, Voice/Video Calls, Screen Share, Groups/Invite Links, Notifications, Linked Devices, Wallpapers, Privacy/OTP) me help kar sakta hoon. Thoda detail bataoge to exact step bata dunga \u2014 aur **HackifyPro Admin team** bhi isi chat me dekh kar reply karegi!` : `Hi! I'm **Charlie** (HAXCHAT's AI assistant) \u2014 I received your message: "${snippet}"

I can help with anything in HAXCHAT (Chats, Gallery/Camera/GIFs, Links, 24h Updates, Voice/Video Calls, Screen Share, Groups & Invite Links, Notifications, Linked Devices, Wallpapers, Privacy & OTP). Share a bit more detail and I'll guide you step by step \u2014 our **HackifyPro Admin team** can also reply right here!`;
}

// api-src/support/_settings.ts
import { createClient as createClient2 } from "@supabase/supabase-js";
var APP_CONFIG_ID = "support_ai";
var CACHE_TTL_MS = 15e3;
var cached = null;
var fallbackState = {
  enabled: true,
  updatedAt: null,
  updatedBy: null,
  persisted: false
};
function getCandidateClients() {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseUrl) return [];
  const candidates = getSupabaseAdminKeyCandidates().filter((c) => c.format !== "sb_publishable");
  return candidates.map(
    (c) => createClient2(cfg.supabaseUrl, c.value, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  );
}
async function getSupportAiGlobalSettings(forceFresh = false) {
  if (!forceFresh && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return cached.value;
  }
  try {
    const clients = getCandidateClients();
    for (const client of clients) {
      const { data, error } = await client.from("app_config").select("payload, updated_at, updated_by").eq("id", APP_CONFIG_ID).maybeSingle();
      if (error) {
        if (isSupabaseKeyRejectedError(error.message)) continue;
        break;
      }
      if (data && data.payload && typeof data.payload === "object") {
        const p = data.payload;
        const value2 = {
          enabled: p.enabled !== false,
          updatedAt: typeof data.updated_at === "string" ? data.updated_at : null,
          updatedBy: typeof data.updated_by === "string" ? data.updated_by : null,
          persisted: true
        };
        fallbackState = value2;
        cached = { value: value2, loadedAt: Date.now() };
        return value2;
      }
      const value = {
        enabled: fallbackState.enabled,
        updatedAt: fallbackState.updatedAt,
        updatedBy: fallbackState.updatedBy,
        persisted: true
      };
      cached = { value, loadedAt: Date.now() };
      return value;
    }
  } catch {
  }
  cached = { value: fallbackState, loadedAt: Date.now() };
  return fallbackState;
}
async function setSupportAiGlobalEnabled(enabled, updatedByUid) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const next = {
    enabled: Boolean(enabled),
    updatedAt: nowIso,
    updatedBy: updatedByUid,
    persisted: false
  };
  let warning;
  try {
    const clients = getCandidateClients();
    if (clients.length === 0) {
      warning = "Supabase admin client is not configured; applied in memory for this instance.";
    } else {
      let lastErr;
      for (const client of clients) {
        const { error } = await client.from("app_config").upsert(
          {
            id: APP_CONFIG_ID,
            payload: { enabled: next.enabled },
            updated_by: updatedByUid,
            updated_at: nowIso
          },
          { onConflict: "id" }
        );
        if (!error) {
          next.persisted = true;
          lastErr = void 0;
          break;
        }
        lastErr = error.message;
        if (!isSupabaseKeyRejectedError(error.message)) break;
      }
      if (lastErr) {
        warning = `${lastErr} (applied in memory for this instance)`;
      }
    }
  } catch (err) {
    warning = err instanceof Error ? err.message : "Database save failed; applied in memory.";
  }
  fallbackState = next;
  cached = { value: next, loadedAt: Date.now() };
  return warning ? { ...next, warning } : next;
}

// api-src/support/ai-reply.ts
var GEMINI_TIMEOUT_MS = 6500;
var aiReplyUserLimiter = new SlidingWindowLimiter(45, 15 * 6e4);
var aiReplyAdminLimiter = new SlidingWindowLimiter(60, 15 * 6e4);
var aiReplyIpLimiter = new SlidingWindowLimiter(90, 15 * 6e4);
function extractErrorStatusAndMessage(err) {
  const errObj = err && typeof err === "object" ? err : null;
  const rawStatus = typeof errObj?.status === "number" ? errObj.status : typeof errObj?.statusCode === "number" ? errObj.statusCode : 0;
  const rawMsg = err instanceof Error ? err.message : String(err ?? "");
  const lower = rawMsg.toLowerCase();
  if (rawStatus === 429 || lower.includes("quota") || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
    return {
      status: 429,
      code: "quota_exceeded",
      message: "Gemini API quota or rate limit reached. Please try again shortly."
    };
  }
  if (rawStatus === 401 || rawStatus === 403 || lower.includes("api key not valid") || lower.includes("permission_denied") || lower.includes("invalid api key")) {
    return {
      status: 403,
      code: "invalid_key",
      message: "Configured GEMINI_API_KEY was rejected by Google AI. Verify the key in server environment variables."
    };
  }
  if (rawStatus === 404 || lower.includes("not found") || lower.includes("is not found for api version")) {
    return {
      status: 404,
      code: "model_not_found",
      message: "Configured Gemini model was not found. Check GEMINI_MODEL (default: gemini-helium)."
    };
  }
  if (rawStatus === 400 || lower.includes("invalid_argument")) {
    return {
      status: 400,
      code: "invalid_request",
      message: "Gemini rejected the request. Check GEMINI_MODEL compatibility and try again."
    };
  }
  return {
    status: 502,
    code: "upstream_error",
    message: "Could not reach Gemini AI right now. Please try again in a moment."
  };
}
async function callGeminiInteraction(apiKey, model, prompt) {
  const ai = createGeminiClient(apiKey);
  let timer;
  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model,
        system_instruction: HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION,
        input: prompt,
        store: false
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Gemini request timed out")), GEMINI_TIMEOUT_MS);
      })
    ]);
    return (typeof interaction.output_text === "string" ? interaction.output_text : "").trim().slice(0, 2e3);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function handler17(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const admin = isCallerAdmin(decoded);
  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, aiReplyIpLimiter, `ai-reply-ip:${ip}`, "Too many AI requests from this network")) {
    return;
  }
  if (!checkRateLimitOrReject(
    res,
    admin ? aiReplyAdminLimiter : aiReplyUserLimiter,
    `ai-reply-uid:${decoded.uid}`,
    "Too many AI support requests"
  )) {
    return;
  }
  let body;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch {
    sendJson(res, 413, { error: "Request payload is too large." });
    return;
  }
  const rawMode = typeof body.mode === "string" ? body.mode.trim() : "user_auto";
  const mode = rawMode === "admin_draft" || rawMode === "admin_test" ? rawMode : "user_auto";
  if ((mode === "admin_draft" || mode === "admin_test") && !admin) {
    sendJson(res, 403, { error: "Administrator access required." });
    return;
  }
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 1500) : "";
  const history = sanitizeHistory(body.history);
  if (mode === "user_auto" && !message) {
    sendJson(res, 400, { error: "Message text is required." });
    return;
  }
  if (mode === "admin_draft" && !message && history.length === 0) {
    sendJson(res, 400, { error: "Select a conversation with messages to draft a reply." });
    return;
  }
  if (mode === "user_auto") {
    const settings = await getSupportAiGlobalSettings();
    if (!settings.enabled) {
      sendJson(res, 200, {
        reply: null,
        enabled: false,
        code: "disabled_by_admin",
        assistantName: SUPPORT_AI_NAME
      });
      return;
    }
  }
  const cfg = resolveGeminiConfig();
  const startedAt = Date.now();
  const sendFallbackReply = (reason) => {
    const lastUserMsg = message || [...history].reverse().find((h) => h.role === "user")?.text || "Hi";
    const reply = generateCharlieFallbackReply(lastUserMsg, history);
    sendJson(res, 200, {
      reply,
      enabled: true,
      assistantName: SUPPORT_AI_NAME,
      model: "charlie-knowledge",
      source: "charlie_builtin",
      fallbackReason: reason,
      mode,
      durationMs: Date.now() - startedAt
    });
  };
  if (!cfg.configured || cfg.modelWarning) {
    if (mode !== "admin_test") {
      sendFallbackReply(cfg.modelWarning ? "invalid_model" : "not_configured");
      return;
    }
    sendJson(res, cfg.modelWarning ? 400 : 503, {
      code: cfg.modelWarning ? "invalid_model" : "not_configured",
      assistantName: SUPPORT_AI_NAME,
      error: cfg.modelWarning || "GEMINI_API_KEY is not configured on the server yet. Charlie is replying using built-in HAXCHAT knowledge until GEMINI_API_KEY is set."
    });
    return;
  }
  const prompt = buildConversationPrompt(mode, message, history);
  try {
    let usedModel = cfg.model;
    let reply = "";
    try {
      reply = await callGeminiInteraction(cfg.apiKey, cfg.model, prompt);
    } catch (primaryErr) {
      const mappedPrimary = extractErrorStatusAndMessage(primaryErr);
      if (mappedPrimary.code === "model_not_found" && cfg.model !== FALLBACK_GEMINI_MODEL) {
        usedModel = FALLBACK_GEMINI_MODEL;
        reply = await callGeminiInteraction(cfg.apiKey, FALLBACK_GEMINI_MODEL, prompt);
      } else {
        throw primaryErr;
      }
    }
    if (!reply) {
      if (mode !== "admin_test") {
        sendFallbackReply("empty_response");
        return;
      }
      sendJson(res, 502, {
        code: "empty_response",
        assistantName: SUPPORT_AI_NAME,
        error: "Gemini returned an empty response. Please try again."
      });
      return;
    }
    sendJson(res, 200, {
      reply,
      assistantName: SUPPORT_AI_NAME,
      model: usedModel,
      source: "gemini",
      mode,
      durationMs: Date.now() - startedAt
    });
  } catch (err) {
    const mapped = extractErrorStatusAndMessage(err);
    console.error(
      "[SUPPORT AI CHARLIE ERROR]",
      cfg.model,
      mapped.code,
      err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240)
    );
    if (mode !== "admin_test") {
      sendFallbackReply(mapped.code);
      return;
    }
    sendJson(res, mapped.status, {
      code: mapped.code,
      assistantName: SUPPORT_AI_NAME,
      error: mapped.message,
      model: cfg.model
    });
  }
}

// api-src/support/ai-status.ts
var aiStatusLimiter = new SlidingWindowLimiter(60, 6e4);
var aiToggleLimiter = new SlidingWindowLimiter(30, 6e4);
async function handler18(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const ip = extractClientIp(req);
  const admin = isCallerAdmin(decoded);
  if (req.method === "POST") {
    if (!admin) {
      sendJson(res, 403, { error: "Administrator access required." });
      return;
    }
    if (!checkRateLimitOrReject(res, aiToggleLimiter, `ai-toggle:${decoded.uid}:${ip}`, "Too many AI toggle requests")) {
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, 4 * 1024);
    } catch {
      sendJson(res, 400, { error: "Invalid request body." });
      return;
    }
    if (typeof body.enabled !== "boolean") {
      sendJson(res, 400, { error: 'Boolean "enabled" field is required.' });
      return;
    }
    const updated = await setSupportAiGlobalEnabled(body.enabled, decoded.uid);
    const cfg2 = resolveGeminiConfig();
    sendJson(res, 200, {
      assistantName: SUPPORT_AI_NAME,
      fallbackEnabled: true,
      globalEnabled: updated.enabled,
      updatedAt: updated.updatedAt,
      updatedBy: updated.updatedBy,
      persisted: updated.persisted,
      warning: updated.warning ?? null,
      configured: cfg2.configured && !cfg2.modelWarning,
      keyPresent: cfg2.configured,
      envKeyName: cfg2.envKeyName,
      model: cfg2.model,
      defaultModel: cfg2.defaultModel,
      isCustomModel: cfg2.isCustomModel,
      source: cfg2.source,
      modelWarning: cfg2.modelWarning
    });
    return;
  }
  if (!checkRateLimitOrReject(res, aiStatusLimiter, `ai-status:${decoded.uid}:${ip}`, "Too many AI status checks")) {
    return;
  }
  const cfg = resolveGeminiConfig();
  const settings = await getSupportAiGlobalSettings();
  if (admin) {
    sendJson(res, 200, {
      assistantName: SUPPORT_AI_NAME,
      fallbackEnabled: true,
      globalEnabled: settings.enabled,
      updatedAt: settings.updatedAt,
      updatedBy: settings.updatedBy,
      persisted: settings.persisted,
      configured: cfg.configured && !cfg.modelWarning,
      keyPresent: cfg.configured,
      envKeyName: cfg.envKeyName,
      model: cfg.model,
      defaultModel: cfg.defaultModel,
      isCustomModel: cfg.isCustomModel,
      source: cfg.source,
      modelWarning: cfg.modelWarning
    });
    return;
  }
  sendJson(res, 200, {
    assistantName: SUPPORT_AI_NAME,
    fallbackEnabled: true,
    globalEnabled: settings.enabled,
    configured: cfg.configured && !cfg.modelWarning,
    model: cfg.configured ? cfg.model : "charlie-knowledge"
  });
}

// api-src/webrtc/ice-config.ts
function cleanEnv(raw) {
  if (!raw) return "";
  let val = raw.trim();
  if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, "");
}
var BASE_STUN_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:global.stun.twilio.com:3478" }
];
async function handler19(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required to fetch ICE server config." });
    return;
  }
  const iceServers = [...BASE_STUN_SERVERS];
  let turnConfigured = false;
  const rawTurnUrls = cleanEnv(process.env.TURN_URLS);
  const turnUsername = cleanEnv(process.env.TURN_USERNAME);
  const turnCredential = cleanEnv(process.env.TURN_CREDENTIAL);
  const parsedUrls = rawTurnUrls.split(",").map((u) => u.trim()).filter((u) => /^turns?:.+/i.test(u));
  if (parsedUrls.length > 0 && turnUsername && turnCredential) {
    iceServers.push({
      urls: parsedUrls.length === 1 ? parsedUrls[0] : parsedUrls,
      username: turnUsername,
      credential: turnCredential
    });
    turnConfigured = true;
  }
  const meteredDomain = cleanEnv(process.env.METERED_TURN_DOMAIN).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const meteredApiKey = cleanEnv(process.env.METERED_TURN_API_KEY);
  if (!turnConfigured && meteredDomain && meteredApiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5e3);
      try {
        const resp = await fetch(
          `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
          { signal: controller.signal }
        );
        if (resp.ok) {
          const list = await resp.json();
          if (Array.isArray(list)) {
            const validTurn = list.filter(
              (item) => Boolean(item) && typeof item === "object" && "urls" in item && (typeof item.urls === "string" || Array.isArray(item.urls))
            );
            if (validTurn.length > 0) {
              iceServers.push(...validTurn);
              turnConfigured = validTurn.some((e) => {
                const u = Array.isArray(e.urls) ? e.urls.join(",") : String(e.urls);
                return /^turns?:/i.test(u) || /,turns?:/i.test(u);
              });
            }
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
    }
  }
  sendJson(res, 200, {
    iceServers,
    turnConfigured
  });
}

// api-src/index.ts
var ROUTES = {
  "/api/health": handler7,
  "/api/otp/status": handler13,
  "/api/email/status": handler6,
  "/api/email/send": handler5,
  "/api/admin/broadcast-email": handler,
  "/api/admin/smtp-status": handler3,
  "/api/admin/smtp-config": handler2,
  "/api/hybrid/status": handler10,
  "/api/hybrid/mirror": handler9,
  "/api/hybrid/sync": handler11,
  "/api/hybrid/hard-delete": handler8,
  "/api/media/upload": handler12,
  "/api/cron/cleanup-updates": handler4,
  "/api/push/config": handler14,
  "/api/push/subscribe": handler16,
  "/api/push/send": handler15,
  "/api/support/ai-status": handler18,
  "/api/support/ai-reply": handler17,
  "/api/webrtc/ice-config": handler19
};
function resolveApiPath(req) {
  const rawUrl = typeof req.url === "string" && req.url.length > 0 ? req.url : "/";
  let pathname = "/";
  let searchParams = null;
  try {
    const parsed = new URL(rawUrl, "http://localhost");
    pathname = parsed.pathname;
    searchParams = parsed.searchParams;
  } catch {
    pathname = rawUrl.split("?")[0] || "/";
  }
  const queryPath = req.query?.__path;
  const fromQuery = typeof queryPath === "string" ? queryPath : Array.isArray(queryPath) && typeof queryPath[0] === "string" ? queryPath[0] : searchParams?.get("__path") || "";
  if (fromQuery) {
    const cleaned = fromQuery.replace(/^\/+/, "").replace(/\/+$/, "");
    return cleaned ? `/api/${cleaned}` : "/api";
  }
  const normalized = pathname.replace(/\/+$/, "");
  return normalized || "/";
}
async function handler20(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const routePath = resolveApiPath(req);
  const routeHandler = ROUTES[routePath];
  if (!routeHandler) {
    sendJson(res, 404, { error: `API route not found: ${routePath}` });
    return;
  }
  try {
    await routeHandler(req, res);
  } catch (err) {
    console.error(`[API ERROR ${routePath}]`, err instanceof Error ? err.stack || err.message : err);
    if (!res.writableEnded) {
      sendJson(res, 500, {
        error: "Internal server error. Check server logs and environment variables."
      });
    }
  }
}
export {
  handler20 as default
};
