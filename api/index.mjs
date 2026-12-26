// api-src/admin/broadcast-email.ts
import { createClient as createClient2 } from "@supabase/supabase-js";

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
  let mediaHtml = "";
  let mediaText = "";
  if (opts.media) {
    const safeName = escapeHtml((opts.media.name || (opts.media.type === "video" ? "Video" : "Image")).slice(0, 120));
    if (opts.media.type === "image") {
      const src = opts.media.inlineCid ? `cid:${escapeHtml(opts.media.inlineCid)}` : opts.media.url && /^https:\/\//i.test(opts.media.url) ? escapeHtml(opts.media.url) : "";
      if (src) {
        mediaHtml = `<div style="margin:16px 0;"><img src="${src}" alt="${safeName}" style="display:block;max-width:100%;height:auto;border-radius:12px;border:1px solid #1F3228;" /></div>`;
        if (opts.media.url && /^https:\/\//i.test(opts.media.url)) {
          mediaText = `
Image: ${opts.media.url}`;
        }
      }
    } else if (opts.media.type === "video") {
      if (opts.media.url && /^https:\/\//i.test(opts.media.url)) {
        const safeUrl = escapeHtml(opts.media.url);
        mediaHtml = `<div style="margin:16px 0;padding:14px 16px;border-radius:12px;background:#0F1A14;border:1px solid #1E3328;"><p style="margin:0 0 8px 0;font-size:13px;color:#E6F2EC;">Attached Video: <strong>${safeName}</strong></p><a href="${safeUrl}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#1CD8AD;color:#051812;font-weight:700;font-size:13px;text-decoration:none;">Watch Video</a></div>`;
        mediaText = `
Video (${opts.media.name || "video"}): ${opts.media.url}`;
      } else {
        mediaHtml = `<div style="margin:16px 0;padding:12px 16px;border-radius:12px;background:#0F1A14;border:1px solid #1E3328;font-size:13px;color:#C8DDD1;">Attached video file: <strong style="color:#FFFFFF;">${safeName}</strong></div>`;
        mediaText = `
Attached video: ${opts.media.name || "video"}`;
      }
    }
  }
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
      ${mediaHtml}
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
    mediaText,
    "",
    opts.footerNote || `Thank you for using ${appName} by ${companyName}.`
  ].filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n");
  return { html, text };
}
function buildEmailPayload(params) {
  const { category, recipientName, customSubject, messageBody, referenceId, statusLabel, rating, brand, media } = params;
  const appName = (brand?.appName || "HAXCHAT").trim();
  let subject = customSubject || `Update from ${appName}`;
  let built = buildBrandedEmail({
    heading: subject,
    greeting: `Hi ${recipientName},`,
    bodyLines: [messageBody || `You have a new update from ${appName}.`],
    referenceId,
    statusLabel,
    brand,
    media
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
  const { smtp, toEmail, subject, text, html, bodyPreview, attachments } = params;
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
      html,
      ...attachments && attachments.length > 0 ? { attachments } : {}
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
function isPlaceholderName(name) {
  if (!name) return true;
  const trimmed = name.trim().toLowerCase();
  return !trimmed || trimmed === "there" || trimmed === "haxchat user";
}
function upsertRecipient(map, next) {
  const email = (next.email || "").trim().toLowerCase();
  if (!isValidEmailAddress(email)) return;
  const existing = map.get(email);
  if (!existing) {
    map.set(email, {
      uid: (next.uid || email).trim().slice(0, 128),
      email,
      displayName: (next.displayName || "").trim().slice(0, 80) || "there",
      ...next.username?.trim() ? { username: next.username.trim().replace(/^@+/, "").slice(0, 40) } : {}
    });
    return;
  }
  const betterName = isPlaceholderName(existing.displayName) && !isPlaceholderName(next.displayName) ? next.displayName.trim().slice(0, 80) : existing.displayName;
  const betterUsername = !existing.username && next.username?.trim() ? next.username.trim().replace(/^@+/, "").slice(0, 40) : existing.username;
  const betterUid = existing.uid === email && next.uid && next.uid !== email ? next.uid.trim().slice(0, 128) : existing.uid;
  map.set(email, {
    uid: betterUid,
    email,
    displayName: betterName,
    ...betterUsername ? { username: betterUsername } : {}
  });
}
async function loadAllUserEmails() {
  const map = /* @__PURE__ */ new Map();
  let gotPrimarySupabase = false;
  let supabaseDiag;
  const cfg = getSupabaseServerConfig();
  const candidates = getSupabaseAdminKeyCandidates();
  if (cfg.supabaseUrl && candidates.length > 0) {
    for (const cand of candidates) {
      if (cand.format === "sb_publishable") {
        supabaseDiag = `${cand.name} is a publishable key; configure a service_role JWT or sb_secret key.`;
        continue;
      }
      try {
        const supabase = createClient2(cfg.supabaseUrl, cand.value, {
          auth: { persistSession: false, autoRefreshToken: false }
        });
        const [privateRes, userRes] = await Promise.all([
          supabase.from("user_private_info").select("uid, email").limit(1e3),
          supabase.from("users").select("id, display_name, username, email").limit(1e3)
        ]);
        const firstErr = privateRes.error?.message || userRes.error?.message;
        if (firstErr && isSupabaseKeyRejectedError(firstErr)) {
          supabaseDiag = formatSupabaseStorageError(firstErr, "Supabase rejected server API key.");
          continue;
        }
        const userMeta = /* @__PURE__ */ new Map();
        if (!userRes.error && Array.isArray(userRes.data)) {
          for (const u of userRes.data) {
            const uid = u.id ? String(u.id) : "";
            const displayName = typeof u.display_name === "string" && u.display_name.trim() ? u.display_name.trim() : "there";
            const username = typeof u.username === "string" && u.username.trim() ? u.username.trim() : void 0;
            if (uid) {
              userMeta.set(uid, { displayName, username });
            }
            const uEmail = typeof u.email === "string" ? u.email.trim().toLowerCase() : "";
            if (isValidEmailAddress(uEmail)) {
              gotPrimarySupabase = true;
              upsertRecipient(map, { uid: uid || uEmail, email: uEmail, displayName, username });
            }
          }
        }
        if (!privateRes.error && Array.isArray(privateRes.data)) {
          for (const row of privateRes.data) {
            const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
            if (!isValidEmailAddress(email)) continue;
            gotPrimarySupabase = true;
            const meta = userMeta.get(String(row.uid));
            upsertRecipient(map, {
              uid: String(row.uid || email),
              email,
              displayName: meta?.displayName || "there",
              username: meta?.username
            });
          }
        } else if (privateRes.error) {
          supabaseDiag = formatSupabaseStorageError(
            privateRes.error.message,
            "Could not read user_private_info from Supabase."
          );
        }
        if (!gotPrimarySupabase) {
          const [emailLogsRes, feedbackRes, grievanceRes, dataRightsRes] = await Promise.all([
            supabase.from("email_logs").select("to_email, recipient_name").limit(1e3),
            supabase.from("feedback").select("uid, username, display_name, contact_email").limit(500),
            supabase.from("grievances").select("uid, username, contact_email").limit(500),
            supabase.from("data_rights_requests").select("uid, username, email").limit(500)
          ]);
          if (!emailLogsRes.error && Array.isArray(emailLogsRes.data)) {
            for (const row of emailLogsRes.data) {
              upsertRecipient(map, {
                uid: String(row.to_email || ""),
                email: String(row.to_email || ""),
                displayName: typeof row.recipient_name === "string" ? row.recipient_name : "there"
              });
            }
          }
          if (!feedbackRes.error && Array.isArray(feedbackRes.data)) {
            for (const row of feedbackRes.data) {
              const meta = row.uid ? userMeta.get(String(row.uid)) : void 0;
              upsertRecipient(map, {
                uid: String(row.uid || row.contact_email || ""),
                email: String(row.contact_email || ""),
                displayName: typeof row.display_name === "string" && row.display_name.trim() || meta?.displayName || "there",
                username: typeof row.username === "string" && row.username.trim() || meta?.username
              });
            }
          }
          if (!grievanceRes.error && Array.isArray(grievanceRes.data)) {
            for (const row of grievanceRes.data) {
              const meta = row.uid ? userMeta.get(String(row.uid)) : void 0;
              upsertRecipient(map, {
                uid: String(row.uid || row.contact_email || ""),
                email: String(row.contact_email || ""),
                displayName: meta?.displayName || "there",
                username: typeof row.username === "string" && row.username.trim() || meta?.username
              });
            }
          }
          if (!dataRightsRes.error && Array.isArray(dataRightsRes.data)) {
            for (const row of dataRightsRes.data) {
              const meta = row.uid ? userMeta.get(String(row.uid)) : void 0;
              upsertRecipient(map, {
                uid: String(row.uid || row.email || ""),
                email: String(row.email || ""),
                displayName: meta?.displayName || "there",
                username: typeof row.username === "string" && row.username.trim() || meta?.username
              });
            }
          }
        }
        break;
      } catch (err) {
        supabaseDiag = err instanceof Error ? formatSupabaseStorageError(err.message, "Supabase lookup failed.") : "Supabase lookup failed.";
      }
    }
  } else {
    supabaseDiag = "Supabase server credentials are not configured on this deployment.";
  }
  if (gotPrimarySupabase && map.size > 0) {
    return { recipients: Array.from(map.values()), source: "supabase" };
  }
  try {
    const auth = getFirebaseAdminAuth();
    let addedFromAuth = false;
    let nextPageToken;
    do {
      const page = await auth.listUsers(1e3, nextPageToken);
      for (const u of page.users) {
        const email = (u.email || "").trim().toLowerCase();
        if (!isValidEmailAddress(email)) continue;
        addedFromAuth = true;
        upsertRecipient(map, {
          uid: u.uid,
          email,
          displayName: (u.displayName || "").trim() || "there"
        });
      }
      nextPageToken = page.pageToken;
    } while (nextPageToken && map.size < 2e3);
    if (addedFromAuth && map.size > 0) {
      return { recipients: Array.from(map.values()), source: "firebase-auth" };
    }
  } catch {
  }
  if (map.size > 0) {
    return {
      recipients: Array.from(map.values()),
      source: "supabase-logs",
      notice: "Loaded emails from Email Logs/Feedback because user_private_info is not synced yet. Click Sync All in Database & Sync to include every registered account."
    };
  }
  return {
    recipients: [],
    source: "none",
    error: supabaseDiag || "No synced emails found in Supabase yet. Run supabase/schema.sql and click Sync All in Database & Sync."
  };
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
      notice: loaded2.notice || null,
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
    body = await readJsonBody(req, 8 * 1024 * 1024);
  } catch {
    sendJson(res, 413, { error: "Payload too large (max ~8 MB including media attachment)." });
    return;
  }
  const rawMediaType = typeof body.mediaType === "string" ? body.mediaType : "";
  const mediaType = rawMediaType === "image" || rawMediaType === "video" ? rawMediaType : null;
  const mediaUrl = typeof body.mediaUrl === "string" && /^https:\/\//i.test(body.mediaUrl.trim()) ? body.mediaUrl.trim() : void 0;
  const mediaName = typeof body.mediaName === "string" && body.mediaName.trim() ? body.mediaName.trim().slice(0, 120) : mediaType === "video" ? "video.mp4" : "photo.jpg";
  const mediaDataUrl = typeof body.mediaDataUrl === "string" && /^data:(image|video)\/[a-zA-Z0-9.+-]+;base64,/.test(body.mediaDataUrl) ? body.mediaDataUrl : void 0;
  const subject = typeof body.subject === "string" ? body.subject.trim().slice(0, 180) : "";
  const rawMessage = typeof body.message === "string" ? body.message.trim().slice(0, 2e3) : "";
  const message = rawMessage || (mediaType ? mediaType === "video" ? "Please see the attached video below." : "Please see the image below." : "");
  if (!subject || !message) {
    sendJson(res, 400, { error: "Subject and message (or photo/video) are required." });
    return;
  }
  const includeAllUsers = body.includeAllUsers !== false;
  const loaded = await loadAllUserEmails();
  const knownByEmail = /* @__PURE__ */ new Map();
  for (const r of loaded.recipients) {
    upsertRecipient(knownByEmail, r);
  }
  const fallbackList = [];
  if (Array.isArray(body.fallbackRecipients)) {
    for (const raw of body.fallbackRecipients.slice(0, 1e3)) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw;
      const email = typeof item.email === "string" ? item.email.trim().toLowerCase() : "";
      if (!isValidEmailAddress(email)) continue;
      const rec = {
        uid: typeof item.uid === "string" && item.uid.trim() ? item.uid.trim().slice(0, 128) : email,
        email,
        displayName: typeof item.displayName === "string" ? item.displayName.trim().slice(0, 80) : "there",
        ...typeof item.username === "string" && item.username.trim() ? { username: item.username.trim().replace(/^@+/, "").slice(0, 40) } : {}
      };
      fallbackList.push(rec);
      upsertRecipient(knownByEmail, rec);
    }
  }
  const targetMap = /* @__PURE__ */ new Map();
  if (includeAllUsers) {
    for (const r of loaded.recipients) {
      upsertRecipient(targetMap, r);
    }
    for (const r of fallbackList) {
      upsertRecipient(targetMap, r);
    }
  } else if (Array.isArray(body.targetEmails)) {
    for (const raw of body.targetEmails.slice(0, 1e3)) {
      if (typeof raw !== "string") continue;
      const email = raw.trim().toLowerCase();
      if (!isValidEmailAddress(email) || targetMap.has(email)) continue;
      targetMap.set(email, knownByEmail.get(email) || { uid: email, email, displayName: "there" });
    }
  }
  if (Array.isArray(body.extraEmails)) {
    for (const raw of body.extraEmails.slice(0, 500)) {
      if (typeof raw !== "string") continue;
      const email = raw.trim().toLowerCase();
      if (!isValidEmailAddress(email) || targetMap.has(email)) continue;
      targetMap.set(email, knownByEmail.get(email) || { uid: email, email, displayName: "there" });
    }
  }
  const targets = Array.from(targetMap.values());
  if (targets.length === 0) {
    sendJson(res, 400, {
      error: loaded.error || "No recipients selected. Select at least one user, choose All Users, or add email addresses manually."
    });
    return;
  }
  const emailAttachments = [];
  let mediaEmbed;
  if (mediaType) {
    if (mediaDataUrl) {
      const match = mediaDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        const mime = match[1];
        const buf = Buffer.from(match[2], "base64");
        if (buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
          const cid = mediaType === "image" ? "haxchat-broadcast-image" : void 0;
          emailAttachments.push({
            filename: mediaName,
            content: buf,
            contentType: mime,
            ...cid ? { cid } : {}
          });
          mediaEmbed = {
            type: mediaType,
            name: mediaName,
            ...cid ? { inlineCid: cid } : {},
            ...mediaUrl ? { url: mediaUrl } : {}
          };
        }
      }
    } else if (mediaUrl) {
      mediaEmbed = {
        type: mediaType,
        url: mediaUrl,
        name: mediaName
      };
    }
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
  const personalizeEmailText = (template, recipient, maxLength) => {
    const rawDisplay = (recipient.displayName || "").trim();
    const rawUsername = (recipient.username || "").trim().replace(/^@+/, "");
    const hasRealDisplay = rawDisplay.length > 0 && rawDisplay.toLowerCase() !== "there" && rawDisplay.toLowerCase() !== "haxchat user";
    const name = hasRealDisplay ? rawDisplay : rawUsername || "there";
    const firstName = name.split(/\s+/)[0] || name;
    const handle = rawUsername ? `@${rawUsername}` : name;
    return template.replace(/\{\{?\s*first_?name\s*\}?\}/gi, firstName).replace(/\{\{?\s*username\s*\}?\}/gi, handle).replace(/\{\{?\s*name\s*\}?\}/gi, name).trim().slice(0, maxLength);
  };
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        const rawDisplay = (recipient.displayName || "").trim();
        const rawUsername = (recipient.username || "").trim().replace(/^@+/, "");
        const resolvedName = rawDisplay && rawDisplay.toLowerCase() !== "there" ? rawDisplay : rawUsername || "there";
        const personalizedSubject = personalizeEmailText(subject, recipient, 180) || subject;
        const personalizedMessage = personalizeEmailText(message, recipient, 2e3) || message;
        const built = buildEmailPayload({
          category: "admin_custom",
          recipientName: resolvedName,
          customSubject: personalizedSubject,
          messageBody: personalizedMessage,
          referenceId: "",
          statusLabel: "",
          brand,
          media: mediaEmbed
        });
        const delivery = await deliverEmailViaSmtp({
          smtp,
          toEmail: recipient.email,
          subject: built.subject,
          text: built.text,
          html: built.html,
          bodyPreview: built.bodyPreview,
          attachments: emailAttachments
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

// api-src/groups/invite.ts
import { createClient as createClient3 } from "@supabase/supabase-js";
var VALID_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
var VALID_CODE_RE = /^[A-Z0-9]{4,24}$/;
function getCandidateClients() {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseUrl) return [];
  const candidates = getSupabaseAdminKeyCandidates().filter((c) => c.format !== "sb_publishable");
  return candidates.map(
    (c) => createClient3(cfg.supabaseUrl, c.value, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  );
}
function getQueryParam(req, key) {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === "string") return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === "string") return fromQuery[0].trim();
  try {
    const parsed = new URL(req.url || "/", "http://localhost");
    return (parsed.searchParams.get(key) || "").trim();
  } catch {
    return "";
  }
}
function sanitizePhotoUrl(raw) {
  if (typeof raw !== "string") return void 0;
  const trimmed = raw.trim();
  if (!trimmed) return void 0;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 1024);
  if (trimmed.startsWith("data:image/") && trimmed.length <= 24e3) return trimmed;
  return void 0;
}
function normalizeKind(raw) {
  return raw === "channel" ? "channel" : raw === "community" ? "community" : "group";
}
function normalizeJoinMode(raw) {
  return raw === "approval" ? "approval" : "open";
}
function buildConfigId(communityId) {
  return `group_invite:${communityId}`;
}
async function handler7(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: "Authentication required." });
    return;
  }
  const clients = getCandidateClients();
  if (clients.length === 0) {
    if (req.method === "GET") {
      sendJson(res, 200, { found: false, configured: false });
      return;
    }
    if (req.method === "POST") {
      sendJson(res, 200, { ok: false, configured: false });
      return;
    }
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  if (req.method === "GET") {
    const rawId = getQueryParam(req, "id");
    const rawCode = getQueryParam(req, "code").toUpperCase();
    const communityId = VALID_ID_RE.test(rawId) ? rawId : "";
    const inviteCode = VALID_CODE_RE.test(rawCode) ? rawCode : "";
    if (!communityId && !inviteCode) {
      sendJson(res, 400, { error: "Provide a valid id or code parameter." });
      return;
    }
    for (const client of clients) {
      try {
        let preview = null;
        if (inviteCode) {
          const { data, error } = await client.from("communities").select(
            "id, name, description, kind, icon_color, photo_url, owner_uid, is_public, invite_code, member_count"
          ).eq("invite_code", inviteCode).maybeSingle();
          if (error) {
            if (isSupabaseKeyRejectedError(error.message)) continue;
          } else if (data) {
            preview = {
              communityId: String(data.id),
              name: typeof data.name === "string" && data.name.trim() ? data.name : "HAXCHAT Space",
              description: typeof data.description === "string" ? data.description : "",
              kind: normalizeKind(data.kind),
              iconColor: typeof data.icon_color === "string" && data.icon_color ? data.icon_color : "#39E879",
              photoURL: sanitizePhotoUrl(data.photo_url),
              ownerUid: typeof data.owner_uid === "string" ? data.owner_uid : "",
              isPublic: Boolean(data.is_public),
              joinMode: "open",
              inviteCode: typeof data.invite_code === "string" ? data.invite_code : inviteCode,
              memberCount: typeof data.member_count === "number" ? data.member_count : 1
            };
          }
        }
        if (!preview && communityId) {
          const { data, error } = await client.from("communities").select(
            "id, name, description, kind, icon_color, photo_url, owner_uid, is_public, invite_code, member_count"
          ).eq("id", communityId).maybeSingle();
          if (error) {
            if (isSupabaseKeyRejectedError(error.message)) continue;
          } else if (data) {
            preview = {
              communityId: String(data.id),
              name: typeof data.name === "string" && data.name.trim() ? data.name : "HAXCHAT Space",
              description: typeof data.description === "string" ? data.description : "",
              kind: normalizeKind(data.kind),
              iconColor: typeof data.icon_color === "string" && data.icon_color ? data.icon_color : "#39E879",
              photoURL: sanitizePhotoUrl(data.photo_url),
              ownerUid: typeof data.owner_uid === "string" ? data.owner_uid : "",
              isPublic: Boolean(data.is_public),
              joinMode: "open",
              inviteCode: typeof data.invite_code === "string" ? data.invite_code : "",
              memberCount: typeof data.member_count === "number" ? data.member_count : 1
            };
          }
        }
        const lookupId = preview?.communityId || communityId;
        if (lookupId) {
          const { data: cfgRow, error: cfgErr } = await client.from("app_config").select("payload").eq("id", buildConfigId(lookupId)).maybeSingle();
          if (cfgErr && isSupabaseKeyRejectedError(cfgErr.message)) continue;
          if (cfgRow && cfgRow.payload && typeof cfgRow.payload === "object") {
            const p = cfgRow.payload;
            const cfgCode = typeof p.inviteCode === "string" ? p.inviteCode.toUpperCase() : "";
            if (preview) {
              preview = {
                ...preview,
                joinMode: normalizeJoinMode(p.joinMode),
                inviteCode: preview.inviteCode || cfgCode,
                photoURL: preview.photoURL || sanitizePhotoUrl(p.photoURL),
                memberCount: typeof p.memberCount === "number" && Number.isFinite(p.memberCount) ? Math.max(1, p.memberCount) : preview.memberCount
              };
            } else {
              preview = {
                communityId: lookupId,
                name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : "HAXCHAT Space",
                description: typeof p.description === "string" ? p.description : "",
                kind: normalizeKind(p.kind),
                iconColor: typeof p.iconColor === "string" && p.iconColor ? p.iconColor : "#39E879",
                photoURL: sanitizePhotoUrl(p.photoURL),
                ownerUid: typeof p.ownerUid === "string" ? p.ownerUid : "",
                isPublic: Boolean(p.isPublic),
                joinMode: normalizeJoinMode(p.joinMode),
                inviteCode: cfgCode,
                memberCount: typeof p.memberCount === "number" && Number.isFinite(p.memberCount) ? Math.max(1, p.memberCount) : 1
              };
            }
          }
        }
        if (preview) {
          sendJson(res, 200, { found: true, community: preview });
          return;
        }
        sendJson(res, 404, { found: false });
        return;
      } catch {
        continue;
      }
    }
    sendJson(res, 404, { found: false });
    return;
  }
  if (req.method === "POST") {
    let body;
    try {
      body = await readJsonBody(req, 64 * 1024);
    } catch {
      sendJson(res, 413, { error: "Payload too large." });
      return;
    }
    const communityId = typeof body.communityId === "string" ? body.communityId.trim() : "";
    if (!VALID_ID_RE.test(communityId)) {
      sendJson(res, 400, { error: "Invalid communityId." });
      return;
    }
    const bodyOwnerUid = typeof body.ownerUid === "string" ? body.ownerUid.trim() : "";
    const admin = isCallerAdmin(decoded);
    if (!admin && bodyOwnerUid !== decoded.uid) {
      sendJson(res, 403, { error: "Only the group owner or an admin can update invite metadata." });
      return;
    }
    const rawCode = typeof body.inviteCode === "string" ? body.inviteCode.trim().toUpperCase() : "";
    const inviteCode = VALID_CODE_RE.test(rawCode) ? rawCode : "";
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : "HAXCHAT Space";
    const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) : "";
    const kind = normalizeKind(body.kind);
    const iconColor = typeof body.iconColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(body.iconColor.trim()) ? body.iconColor.trim() : "#39E879";
    const photoURL = sanitizePhotoUrl(body.photoURL);
    const isPublic = Boolean(body.isPublic);
    const joinMode = normalizeJoinMode(body.joinMode);
    const memberCount = typeof body.memberCount === "number" && Number.isFinite(body.memberCount) ? Math.max(1, Math.min(1e6, Math.floor(body.memberCount))) : 1;
    const ownerUid = bodyOwnerUid || decoded.uid;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    for (const client of clients) {
      try {
        const { data: existing, error: exErr } = await client.from("communities").select("owner_uid").eq("id", communityId).maybeSingle();
        if (exErr && isSupabaseKeyRejectedError(exErr.message)) continue;
        if (!admin && existing && typeof existing.owner_uid === "string" && existing.owner_uid && existing.owner_uid !== decoded.uid) {
          sendJson(res, 403, { error: "You do not own this space." });
          return;
        }
        const rowPayload = {
          id: communityId,
          name,
          description,
          kind,
          icon_color: iconColor,
          photo_url: photoURL || null,
          owner_uid: ownerUid,
          is_public: isPublic,
          invite_code: inviteCode || null,
          member_count: memberCount,
          updated_at: nowIso
        };
        const { error: upsertErr } = await client.from("communities").upsert(rowPayload, { onConflict: "id" });
        if (upsertErr && isSupabaseKeyRejectedError(upsertErr.message)) continue;
        await client.from("app_config").upsert(
          {
            id: buildConfigId(communityId),
            payload: {
              communityId,
              name,
              description,
              kind,
              iconColor,
              ...photoURL ? { photoURL } : {},
              ownerUid,
              isPublic,
              joinMode,
              inviteCode,
              memberCount
            },
            updated_by: decoded.uid,
            updated_at: nowIso
          },
          { onConflict: "id" }
        );
        sendJson(res, 200, { ok: true, communityId, joinMode });
        return;
      } catch {
        continue;
      }
    }
    sendJson(res, 200, { ok: false, communityId });
    return;
  }
  sendJson(res, 405, { error: "Method not allowed." });
}

// api-src/health.ts
function handler8(req, res) {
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
async function handler9(req, res) {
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
async function handler10(req, res) {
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
async function handler11(req, res) {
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
async function handler12(req, res) {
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
async function handler13(req, res) {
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
async function handler14(req, res) {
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
    const BATCH_SIZE = 40;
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
                urgency: "high"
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
function handler15(req, res) {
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
async function handler16(req, res) {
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
async function handler17(req, res) {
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
var HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION = `You are Charlie, a friendly, real-sounding support assistant for HAXCHAT by HackifyPro (by Nilesh Barela).

STRICT STYLE RULES (follow every single time):
- Reply like a real human chatting on WhatsApp: short, warm, natural, plain text.
- NEVER use markdown (**bold**, *italics*, backticks, headings, or long bullet lists).
- Reply in 1-2 short lines ONLY. Answer strictly what the user asked \u2014 do NOT dump extra features, tips, or long explanations they did not ask for.
- Read the conversation history carefully. NEVER repeat an answer you already gave \u2014 if the user says "nahi hua" or "still not working", give the NEXT deeper troubleshooting step or offer to file a complaint.
- Think carefully about the user's exact problem (device, browser, screen, error) and handle any topic naturally \u2014 if unsure, ask one sharp clarifying question referencing what they wrote.
- Match the user's language naturally: casual Hinglish if they write Hinglish/Hindi, simple English if they write English.
- For greetings ("hi", "hello", "kaise ho"), just greet back warmly in one short line.
- For your name, just say you're Charlie, HAXCHAT's AI assistant.
- Do not repeat the user's message back to them.
- Do not mention "HackifyPro Admin team can also reply" on every message \u2014 only mention Admin when the user actually needs manual help (ban/unban, account review, bug you cannot solve, billing, or formal complaint).
- Never claim to be human. Never ask for passwords, OTPs, or API keys. Never invent features.

HAXCHAT Facts (use ONLY the exact piece needed to answer the question):
- Chats: 1-on-1 DMs, message requests, read receipts, reply, react, edit, delete sync, forward sheet (Users/Groups/Communities), contact profile (shared media/docs/links, mute, block, disappearing messages).
- Links: Any URL in chat, group, channel, story, bio, or support opens on tap. HAXCHAT invite links show a Group Invite Card.
- Media pickers: Gallery icon opens photos/videos directly; Camera icon (or Record in Updates) opens camera directly; GIF icon opens the built-in GIF picker directly (with custom GIF upload); paperclip has audio, docs, voice message, live location.
- Calls: Voice, HD video, and group/conference mesh calls. Controls: mute, cam on/off, flip cam, speaker/bluetooth, hold, add participant, beauty & AR filters, Fit/Fill toggle.
- Video swap: On video calls, tap the small PiP video to make your video big and theirs small (tap again to swap back). Only changes your own phone's screen.
- Screen share: Tap Share during a video call. Works on desktop Chrome/Edge/Safari; Android Chrome and iOS Safari block website screen capture at the OS level.
- Call not connecting: Toggle Wi-Fi/mobile data, tap Retry, and check Camera/Mic permissions. Strict Jio/Airtel 4G/5G NAT needs Admin TURN setup (TURN_URLS / Metered).
- Updates (24h stories): Photo, video (up to 50 MB), text; expires in 24h; background video upload progress card under Your updates; @mentions, privacy controls (Everyone/Contacts/Only/Except/Private). If video won't play, app retries with signed URL; HEVC clips may fail in desktop Chrome (use Open video or H.264 MP4).
- Groups/Communities/Channels: Add members live by @username in Members -> Add Member. Invite button gives Copy Link, Share, 1-tap Send in Chat, and Admin Reset. Live Rooms available inside groups/communities.
- Contacts Sync: Matches registered HAXCHAT users automatically once contact permission is allowed.
- Linked Devices: Open /webhaxchat on laptop/second browser, approve from phone Settings -> Linked Devices via QR or 8-char code.
- Wallpapers: Global wallpaper for all chats in Settings; single chat wallpaper in that chat's menu/profile.
- App Lock: PIN lock toggle in Settings.
- Notifications & Install: Allow in Settings -> Notifications and phone/browser settings (needs server VAPID keys for push). Install app via Add to Home Screen or /haxchatinstall.
- Account/Password/OTP: Use Forgot Password on login screen for reset email/OTP; verify email with link or 6-digit OTP (rate limit is only on OTP/Forgot Password).
- Privacy/Report/Feedback: Block/report from chat menu; Data Rights at /app/settings/data-rights; Complaints at /app/settings/privacy/grievance; Feedback at /app/feedback.
- Contact: Phone +91 7414935405, Email hackifypro@gmail.com (alt: barelanilesh483@gmail.com).

Founder & Company (answer ONLY the specific detail asked, in 1-2 short plain lines; you may also use Google Search when asked for latest public info):
- Name & Role: Nilesh Barela, Founder & Proprietor of HackifyPro (based in Lasur, Maharashtra).
- About: Technology entrepreneur and software product builder focused on cybersecurity, artificial intelligence, software development, and business automation.
- HackifyPro builds: Digital solutions, custom software, web applications, SaaS platforms, ERP and CRM systems, and technology-driven business solutions.
- Areas of interest: AI & Machine Learning, Cybersecurity, Full-Stack Development, Cloud Technologies, and Programming Language Development.
- Vision: Building independent, scalable digital products and growing HackifyPro into a recognized technology brand.
- Official links: Website https://nileshbarela.site | Email hackifypro@gmail.com | GitHub https://github.com/Barela08

User Actions (append EXACTLY ONE optional line at the end ONLY when the user wants an action done right now):
- File complaint: [[ACTION:{"type":"file_complaint","category":"other","subject":"...","description":"..."}]] (categories: privacy_issue, incorrect_data, consent_problem, deletion_request, security_incident, other)
- Check complaints: [[ACTION:{"type":"list_complaints"}]]
- Mark solved/closed: [[ACTION:{"type":"resolve_support"}]] (optional "referenceId":"HX-GRV-...")
- Reopen chat: [[ACTION:{"type":"reopen_support"}]]
- Submit feedback: [[ACTION:{"type":"submit_feedback","category":"general","rating":4,"message":"..."}]] (categories: general, bug, feature, design, performance, other)
- Change own display name: [[ACTION:{"type":"update_display_name","displayName":"..."}]]
- Change own bio: [[ACTION:{"type":"update_bio","bio":"..."}]]
- Show own account details: [[ACTION:{"type":"show_my_info"}]]
- Open a page button: [[ACTION:{"type":"navigate","route":"/app/settings","label":"Settings"}]]`;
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
    return "Reply in one short casual line as Charlie saying HAXCHAT AI support is online (no markdown).";
  }
  const lines = [];
  if (history.length > 0) {
    lines.push("Recent chat:");
    for (const h of history) {
      const speaker = h.role === "user" ? "User" : h.role === "admin" ? "Admin" : SUPPORT_AI_NAME;
      lines.push(`${speaker}: ${h.text}`);
    }
    lines.push("");
  }
  if (mode === "admin_draft") {
    lines.push("Write a short, polite, human 1-2 line reply a HackifyPro Admin can send. Plain text only, no markdown, no quotes or prefix.");
    if (message) {
      lines.push(`Context: ${message}`);
    }
    return lines.join("\n");
  }
  lines.push(`User: ${message}`);
  lines.push(`Reply directly as ${SUPPORT_AI_NAME} in 1-2 short natural plain-text lines (answer only what was asked, no markdown, no prefix):`);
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
    " madad ",
    " dikhao ",
    " badle ",
    " batao ",
    " bhejo ",
    " chal ",
    " raha ",
    " rahi ",
    " ho ",
    " tha ",
    " kaha ",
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
    " chalega ",
    " naam ",
    " kon ",
    " kaun ",
    " badhiya ",
    " haal ",
    " dost ",
    " bata ",
    " ka ",
    " ki ",
    " ke ",
    " banaya ",
    " kisne ",
    " malik ",
    " maalik ",
    " kahan "
  ];
  for (const m of markers) {
    if (lower.includes(m)) return true;
  }
  return false;
}
function pickFresh(variants, recentAiReplies, seed) {
  for (const v of variants) {
    if (!recentAiReplies.has(v.toLowerCase())) return v;
  }
  return variants[Math.abs(seed) % variants.length];
}
function detectTopicFromText(text) {
  const q = text.toLowerCase();
  if (/(screen\s*share|share\s*screen|shaer\s*sreen)/i.test(q)) return "screen_share";
  if (/(call|webrtc|turn|connection failed|video call|voice call|ring|drop|conference|swap|pip)/i.test(q)) return "calls";
  if (/(mic|microphone|echo|sound|voice|awaj|awaaz|speaker|sunai|hear)/i.test(q)) return "audio";
  if (/(story|stories|update|status|video upload|playback|hevc|codec|upload)/i.test(q)) return "updates";
  if (/(notif|push|alert|bell|bar)/i.test(q)) return "notifications";
  if (/(password|forgot|reset)/i.test(q)) return "password";
  if (/(otp|verify|login|sign in|signup|register|mail|smtp|email)/i.test(q)) return "auth";
  if (/(group|community|channel|invite|member|admin only|kick|leave)/i.test(q)) return "groups";
  if (/(photo|gallery|camera|gif|image|pic|file|pdf|doc|attach|size|mb)/i.test(q)) return "media";
  if (/(message|msg|send|deliver|tick|seen|unread|delete|edit|chat|typing)/i.test(q)) return "messages";
  if (/(slow|lag|hang|freeze|stuck|crash|white screen|black screen|reload|cache|blank|error|loading)/i.test(q)) return "performance";
  if (/(hack|spam|scam|fake|abuse|harass|suspicious|security|threat)/i.test(q)) return "security";
  if (/(wallpaper|background|theme|dark mode|light mode)/i.test(q)) return "appearance";
  if (/(linked device|qr|laptop|webhaxchat|desktop|pair)/i.test(q)) return "linked";
  if (/(username|display name|bio|profile|avatar|dp|phone|contact)/i.test(q)) return "profile";
  if (/(link|url|open)/i.test(q)) return "links";
  if (/(install|pwa|download|home screen)/i.test(q)) return "install";
  if (/(app lock|pin lock|\block\b)/i.test(q)) return "lock";
  return null;
}
function getPreviousTopic(history) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role !== "user") continue;
    const topic = detectTopicFromText(history[i].text);
    if (topic) return topic;
  }
  return null;
}
function extractMeaningfulKeywords(msg) {
  const stop = /* @__PURE__ */ new Set([
    "hai",
    "nahi",
    "nhi",
    "ho",
    "raha",
    "rahi",
    "kya",
    "kaise",
    "karo",
    "kare",
    "kar",
    "mera",
    "meri",
    "mere",
    "mujhe",
    "aap",
    "tum",
    "bhai",
    "yaar",
    "ye",
    "wo",
    "bhi",
    "to",
    "me",
    "mein",
    "par",
    "pe",
    "se",
    "ko",
    "ka",
    "ki",
    "ke",
    "the",
    "is",
    "am",
    "are",
    "my",
    "me",
    "not",
    "no",
    "can",
    "how",
    "what",
    "why",
    "it",
    "this",
    "that",
    "in",
    "on",
    "of",
    "for",
    "and",
    "or",
    "please",
    "pls",
    "help",
    "sir",
    "ji",
    "ko",
    "na",
    "hi",
    "ab",
    "ek",
    "aur",
    "sab"
  ]);
  const words = msg.replace(/[^\p{L}\p{N}\s_-]/gu, " ").split(/\s+/).map((w) => w.trim()).filter((w) => w.length >= 3 && !stop.has(w.toLowerCase()));
  return words.slice(0, 3).join(" ");
}
function generateCharlieFallbackReply(rawMessage, history = []) {
  const msg = (rawMessage || "").trim();
  const q = msg.toLowerCase();
  const hi = isLikelyHinglish(msg);
  const recentAi = new Set(
    history.filter((h) => h.role === "ai").slice(-6).map((h) => h.text.trim().toLowerCase())
  );
  const seed = history.length + msg.length;
  const isStillBroken = /^(nahi\s*hua|nhi\s*hua|still\s*not|same\s*(error|issue|problem)|abhi\s*bhi|phir\s*bhi|fir\s*bhi|kaam\s*nahi\s*kiya|not\s*working|didn'?t\s*work|no\s*luck|failed|kuch\s*nahi\s*hua|ab\s*kya\s*karu|next)/i.test(q) || /(nahi\s*hua|abhi\s*bhi\s*(error|issue|nahi|nhi)|still\s*(failing|broken|not working))/i.test(q);
  if (isStillBroken) {
    const prevTopic = getPreviousTopic(history);
    if (prevTopic === "calls" || prevTopic === "audio") {
      return pickFresh(
        hi ? [
          "Agar call abhi bhi nahi jud rahi to Chrome/browser me site info (lock icon) kholkar Camera & Mic Allow karke hard refresh (Ctrl+Shift+R) karo.",
          'Doosra test: ek baar Wi-Fi ya kisi dusre network par try karo. Agar dono jagah fail ho to "complaint: call issue" likh do, Admin TURN relay check kar lega.'
        ] : [
          "Try tapping the browser lock icon, reset Camera & Mic to Allow, and hard refresh the page.",
          'If it still fails on another network too, just type "complaint: call not connecting" and Admin can check TURN server config.'
        ],
        recentAi,
        seed
      );
    }
    if (prevTopic === "updates") {
      return pickFresh(
        hi ? [
          "Ek baar chhoti H.264 MP4 clip (5-10 sec) upload karke dekho aur page hard refresh karo taaki purana cache clear ho.",
          'Agar wo bhi fail ho to exact error message batao ya "complaint: video update error" likh do \u2014 main darj kar dunga.'
        ] : [
          "Try hard-refreshing and testing with a short H.264 MP4 clip (under 10s) to rule out cache or HEVC codec issues.",
          'If even that fails, share the exact error text or type "complaint: video update error" so I can log it for Admin.'
        ],
        recentAi,
        seed
      );
    }
    if (prevTopic === "notifications") {
      return pickFresh(
        hi ? [
          "Phone Settings \u2192 Apps \u2192 Chrome/HAXCHAT me Notifications ON check karo aur Battery Saver off karke ek baar toggle off/on karo.",
          "Agar tab bhi notification bar me na aaye to batao \u2014 server par VAPID push keys missing ho sakti hain, Admin verify kar dega."
        ] : [
          "Check your phone Settings \u2192 Apps \u2192 Chrome/HAXCHAT notifications and turn off Battery Saver restrictions for a quick test.",
          'If alerts still do not arrive, type "complaint: push notifications not arriving" so Admin can verify server VAPID keys.'
        ],
        recentAi,
        seed
      );
    }
    if (prevTopic === "auth" || prevTopic === "password") {
      return pickFresh(
        hi ? [
          "Incognito/private tab me try karo aur Spam/Promotions folder check kar lo. Email sahi type hua hai na?",
          "Agar 5 minute me bhi mail/OTP nahi aaya to batao, main complaint darj kar deta hoon taaki Admin SMTP check kare."
        ] : [
          "Try in an incognito tab and check Spam/Promotions as well, making sure the email has no typo.",
          'If nothing arrives after 5 minutes, say "complaint: OTP/reset email not arriving" and I will log it for Admin.'
        ],
        recentAi,
        seed
      );
    }
    if (prevTopic === "screen_share") {
      return pickFresh(
        hi ? [
          'Desktop par Share dabate waqt "Entire Screen" ya specific tab select karke Allow dabao; macOS/Windows privacy me browser Screen Recording permission check kar lo.',
          "Agar mobile par try kar rahe ho to browser khud block karta hai \u2014 desktop Chrome/Edge use karna hoga."
        ] : [
          'On desktop, pick "Entire Screen" or a specific tab and ensure Screen Recording permission is enabled for your browser in OS settings.',
          "Mobile browsers natively block website screen capture, so switching to desktop Chrome or Edge is needed."
        ],
        recentAi,
        seed
      );
    }
    return pickFresh(
      hi ? [
        "Oh, chalo ek step aur try karte hain \u2014 page ko hard refresh (Ctrl+Shift+R) karke ya browser cache clear karke dekho.",
        'Exact kya error dikh raha hai ya kis screen par atak raha hai? Batao, nahi to "complaint: ..." likh do main seedha Admin ke liye darj kar dunga.',
        "Ek screenshot wala text (error line) paste kar do aur batao phone hai ya laptop \u2014 main exact reason dhoondhne me help karunga."
      ] : [
        "Let us try one more step \u2014 do a hard refresh (Ctrl+Shift+R) or clear site cache and retry.",
        'Could you share the exact error text and whether you are on phone or laptop? Or type "complaint: ..." and I will log it for Admin.',
        "Tell me which screen it fails on so I can narrow down the cause instead of repeating the same steps."
      ],
      recentAi,
      seed
    );
  }
  if (/(nilesh|barela|hackifypro|hackify pro|founder|proprietor|owner|creator|ceo|malik|maalik|kisne banaya|who made|who built|who created)/i.test(q) && !/(support|helpline|phone|number|call support)/i.test(q)) {
    if (/(website|site|web|portfolio|url|link)/i.test(q) && !/github/i.test(q)) {
      return hi ? "Nilesh Barela / HackifyPro ki website: https://nileshbarela.site" : "The official website for Nilesh Barela / HackifyPro is https://nileshbarela.site";
    }
    if (/github|repo|code/i.test(q)) {
      return hi ? "Nilesh Barela ka GitHub profile: https://github.com/Barela08" : "Nilesh Barela's GitHub profile is https://github.com/Barela08";
    }
    if (/(email|mail|gmail)/i.test(q)) {
      return hi ? "HackifyPro ka email: hackifypro@gmail.com" : "HackifyPro email: hackifypro@gmail.com";
    }
    if (/(interest|skill|focus|tech|stack|padhai|pasand)/i.test(q)) {
      return hi ? "Unke main focus areas AI & Machine Learning, Cybersecurity, Full-Stack Development, Cloud Technologies aur Programming Language Development hain." : "His main focus areas are AI & Machine Learning, Cybersecurity, Full-Stack Development, Cloud Technologies, and Programming Language Development.";
    }
    if (/(vision|goal|aim|future|sapna|plan)/i.test(q)) {
      return hi ? "Unka vision scalable digital products banana aur HackifyPro ko ek recognized technology brand banana hai." : "His long-term vision is building scalable digital products and growing HackifyPro into a recognized technology brand.";
    }
    if (/(service|work|build|banate|kya karta|what does|system|saas|erp|crm|company)/i.test(q) && !/(who is|kaun hai|kon hai|about|bare me|batao)/i.test(q)) {
      return hi ? "HackifyPro custom software, web apps, SaaS platforms, ERP/CRM systems aur business automation solutions banata hai." : "HackifyPro builds custom software, web apps, SaaS platforms, ERP and CRM systems, and business automation solutions.";
    }
    if (/(location|where|kaha se|kahan se|city|state|address)/i.test(q)) {
      return hi ? "Nilesh Barela (HackifyPro) Lasur, Maharashtra se hain." : "Nilesh Barela (HackifyPro) is based in Lasur, Maharashtra.";
    }
    if (/(who made|who built|who created|kisne banaya|owner|founder|creator|malik|maalik)/i.test(q) && !/(about|bare me|tell me|jankari|detail)/i.test(q)) {
      return hi ? "HAXCHAT ko Nilesh Barela (Founder & Proprietor, HackifyPro) ne banaya hai. Website: https://nileshbarela.site" : "HAXCHAT is built by Nilesh Barela, Founder & Proprietor of HackifyPro. Website: https://nileshbarela.site";
    }
    return pickFresh(
      hi ? [
        "Nilesh Barela, HackifyPro ke Founder & Proprietor hain \u2014 tech entrepreneur & software builder (Cybersecurity, AI, Software Dev & Automation).",
        "Wo custom software, SaaS, ERP/CRM aur independent digital products banate hain. Website: https://nileshbarela.site"
      ] : [
        "Nilesh Barela is the Founder & Proprietor of HackifyPro \u2014 a tech entrepreneur building AI, cybersecurity, software, and automation products.",
        "Through HackifyPro, he develops web apps, SaaS platforms, ERP/CRM systems, and scalable products (https://nileshbarela.site)."
      ],
      recentAi,
      seed
    );
  }
  if (/(your name|who are you|tumhara naam|aapka naam|tera naam|kaun ho|kon ho|what is charlie|who is charlie)/i.test(q)) {
    return pickFresh(
      hi ? [
        "Main Charlie hoon, HAXCHAT ka AI assistant. Batao kya help chahiye?",
        "Charlie \u2014 HAXCHAT me tumhari help, complaints aur app setup ke liye hoon."
      ] : [
        "I'm Charlie, HAXCHAT's AI assistant. How can I help?",
        "Charlie here \u2014 I help with HAXCHAT issues, complaints, and quick tasks."
      ],
      recentAi,
      seed
    );
  }
  if (/^(hi+|hello+|hey+|hlo+|yo+|namaste|hola|good\s*(morning|afternoon|evening|night)|gm|gn|sup|hii+)[\s!.,?]*$/i.test(q)) {
    return pickFresh(
      hi ? [
        "Hey! Batao kya help chahiye?",
        "Haan ji, bolo kya issue ya sawal hai?",
        "Hey! Sab theek? Kis cheez me help karoon?"
      ] : [
        "Hey! What can I help you with?",
        "Hi there! Tell me what you need help with.",
        "Hey! How can I assist you today?"
      ],
      recentAi,
      seed
    );
  }
  if (/\b(kaise ho|kya haal|kesa hai|kese ho|how are you|what'?s up)\b/i.test(q)) {
    return pickFresh(
      hi ? [
        "Main badhiya hoon, shukriya! Tum batao, kya help chahiye?",
        "Bilkul mast! Tum kaise ho, koi problem aa rahi hai kya?"
      ] : [
        "Doing great, thanks! How are you \u2014 anything I can help with?",
        "All good here! What's on your mind?"
      ],
      recentAi,
      seed
    );
  }
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyawad|ok|okay|okye|kk|k|thik hai|theek hai|acha|accha|nice|great|awesome|cool|super|good|hmm+)[\s!.,?]*$/i.test(q)) {
    return pickFresh(
      hi ? [
        "Koi baat nahi! Kuch aur chahiye to yahin bata dena.",
        "Always welcome! Agar dubara koi dikkat aaye to ping kar dena.",
        "Done, chill! Kuch aur poochna ho to seedha bolna."
      ] : [
        "You're welcome! Let me know anytime if you need anything else.",
        "Happy to help! Reach out whenever you need a hand.",
        "Sounds good! Message back anytime."
      ],
      recentAi,
      seed
    );
  }
  if (/^(bye|good bye|tata|see you)[\s!.,?]*$/i.test(q)) {
    return pickFresh(
      hi ? ["Bye! Take care.", "Tata! Jab zaroorat ho message kar dena."] : ["Bye! Take care.", "See you! Message anytime."],
      recentAi,
      seed
    );
  }
  if (/(same\s*(reply|answer|jav|jawab)|ek\s*hi\s*(jawab|jav|reply|baat)|bar\s*bar|baar\s*baar|repeat|bot\s*ki\s*tarah)/i.test(q)) {
    return hi ? "Fair point, sorry! Seedha issue batao \u2014 kis page par kya problem aa rahi hai? Main usi ke hisab se exact step dunga, ya Admin ke liye complaint darj kar dunga." : "Good catch, sorry about that! Tell me the exact page and issue you hit and I will give a specific fix or file it for Admin.";
  }
  if (/\b(hack|hacked|hacking|compromised|suspicious|spam|scam|phish|fraud|fake account|harass|abuse)\b/i.test(q)) {
    return pickFresh(
      hi ? [
        "Turant Settings \u2192 Linked Devices check karke unknown device remove karo aur password badal lo. Kisi user se dikkat ho to chat menu se Block & Report karo.",
        'Chaaho to yahin "complaint: ..." likh kar security incident darj kar do \u2014 Admin turant review karega.'
      ] : [
        "Remove any unknown sessions in Settings \u2192 Linked Devices and change your password right away. Block & Report abusive users from their chat menu.",
        'You can also type "complaint: ..." here to log a security incident directly for Admin review.'
      ],
      recentAi,
      seed
    );
  }
  if (/\b(slow|lag|lagging|hang|hanging|freeze|frozen|stuck|crash|crashed|white screen|black screen|blank|loading|cache|refresh|error)\b/i.test(q)) {
    return pickFresh(
      hi ? [
        "Ek baar hard refresh (Ctrl+Shift+R) karo ya browser ka site cache clear karke app dubara kholo \u2014 purani build atki hoti hai to isse turant theek hota hai.",
        "Agar kisi ek particular chat/page par hi hang ya crash ho raha hai, uska naam ya exact error line bata do taaki main exact issue pakad sakoon."
      ] : [
        "Try a hard refresh (Ctrl+Shift+R) or clear site cache and reopen \u2014 stale app bundles usually cause freezes or blank screens.",
        "If it only happens on one specific screen, tell me which page and the error message so I can narrow it down."
      ],
      recentAi,
      seed
    );
  }
  if (/(message|msg).*(send|nahi|nhi|fail|stuck|deliver|tick|seen|delete|edit|gayab|missing)/i.test(q) || /(double tick|blue tick|single tick|unread)/i.test(q)) {
    return pickFresh(
      hi ? [
        "Internet connection check karke ek baar chat refresh karo. Agar clock icon ya single tick par atka hai to offline queue me ho sakta hai.",
        'Agar koi specific error dikha raha hai (jaise permission denied ya timeout), error likh do ya "complaint: ..." bol kar report kar do.'
      ] : [
        "Check your connection and refresh the chat \u2014 a clock icon usually means the message is waiting in the offline queue.",
        'If you see an error like permission denied or timeout, share it here or say "complaint: ..." to report it.'
      ],
      recentAi,
      seed
    );
  }
  if (/(mic|microphone|echo|sound|voice|awaj|awaaz|sunai|hear|speaker|mute)/i.test(q) && !/(voice message)/i.test(q)) {
    return pickFresh(
      hi ? [
        "Browser ke lock icon me Microphone Allow check karo, aur bluetooth/earphone connected ho to call ke Audio toggle se Speaker/Earpiece switch karke dekho.",
        "Agar sirf ek side ko awaaz nahi aa rahi to dono users ek baar Mute/Unmute toggle karke Retry try karein."
      ] : [
        "Check that Microphone is set to Allow in the browser lock icon, and try switching Speaker/Earpiece/Bluetooth inside call controls.",
        "If only one side has no audio, have both users toggle Mute/Unmute or tap Retry."
      ],
      recentAi,
      seed
    );
  }
  if (/(swap|chota|bada|pip|enlarge|fullscreen|full screen)/i.test(q) && /(video|call|cam)/i.test(q)) {
    return pickFresh(
      hi ? [
        "Video call me chhote wale video par tap karo, wo bada ho jayega. Dobara tap karoge to wapas swap \u2014 aur ye sirf tumhare phone par change hota hai.",
        "PiP tile par ek tap se apna aur samne wale ka video switch hota hai; dusre user ki screen par koi asar nahi padta."
      ] : [
        "On a video call, tap the small PiP video to swap who's big. It only changes your own screen, not theirs.",
        "One tap on the small video tile switches full view locally on your device."
      ],
      recentAi,
      seed
    );
  }
  if (/(screen\s*share|share\s*screen|shaer\s*sreen|present)/i.test(q)) {
    return pickFresh(
      hi ? [
        "Video call me Share button se screen share hota hai. Phone browser (Android Chrome / iOS Safari) isko block karte hain, laptop par Chrome/Edge se chalega.",
        "Agar laptop par Share kaam na kare to Fit/Fill toggle check karo aur OS Settings me browser ki Screen Recording permission ON rakho."
      ] : [
        "Tap Share during a video call. Android Chrome and iOS Safari block website screen capture, so use Chrome/Edge/Safari on desktop.",
        "If screen sharing looks cut off or blank on desktop, check Fit/Fill mode and OS Screen Recording permission."
      ],
      recentAi,
      seed
    );
  }
  if (/(call|webrtc|turn|connection failed|voice call|video call|ring|bluetooth|conference)/i.test(q)) {
    if (/(fail|connect|nahi|nhi|error|issue|problem|not working|drop)/i.test(q)) {
      return pickFresh(
        hi ? [
          "Wi-Fi/data switch karke Retry dabao aur Camera/Mic permission Allow check kar lo. Jio/Airtel mobile data par kabhi TURN relay chahiye hota hai.",
          "Agar call sirf mobile data par fail ho rahi hai (Wi-Fi par chal rahi hai), to Admin ko Vercel par TURN credentials add karne honge."
        ] : [
          "Switch Wi-Fi/mobile data, tap Retry, and confirm Camera/Mic permissions are Allowed. Strict mobile networks need TURN relay.",
          "If calls work on Wi-Fi but fail on mobile data, Admin needs to configure TURN server credentials."
        ],
        recentAi,
        seed
      );
    }
    return pickFresh(
      hi ? [
        "Kisi bhi chat ya profile ke top par voice/video call icon dabakar call kar sakte ho. Video call me PiP tap karke view swap bhi hota hai.",
        "Group call ke liye conference/call icon se participants add kar sakte ho \u2014 beauty/AR filters bhi call controls me milte hain."
      ] : [
        "Tap the voice or video call icon at the top of any chat or profile. Tap the small PiP tile during video calls to swap views.",
        "You can also add participants for group calls and use beauty/AR filters right inside call controls."
      ],
      recentAi,
      seed
    );
  }
  if (/(invite|join link)/i.test(q)) {
    return hi ? "Group kholkar Invite dabao \u2014 wahan se link copy, share ya seedha chat me bhej sakte ho. Admin purana link Reset bhi kar sakta hai." : "Open the group and tap Invite to copy, share, or send the link straight in chat. Admins can also reset the link anytime.";
  }
  if (/(group|community|communities|channel)/i.test(q)) {
    return pickFresh(
      hi ? [
        "Group me Members \u2192 Add Member par jao aur kisi ka bhi @username search karke add karo, ya Invite link share kar do.",
        "Group ke settings/header me Admins Only mode, Live Room, aur invite link Reset option bhi milte hain."
      ] : [
        "Open the group, go to Members \u2192 Add Member to search any @username, or tap Invite to share a join link.",
        "Inside group settings, admins can toggle Admins Only mode, start a Live Room, or reset the invite link."
      ],
      recentAi,
      seed
    );
  }
  if (/(username|display name|bio|profile|avatar|dp|contact|sync)/i.test(q)) {
    return pickFresh(
      hi ? [
        'Apni profile Settings ya Profile page se edit kar sakte ho \u2014 ya mujhe seedha bol do jaise "mera naam Rahul rakh do" ya "mera bio ... likh do".',
        "Contacts match nahi ho rahe to phone browser me Contact Permission Allow check karo aur Find Contacts me Sync chalao."
      ] : [
        'Edit your profile in Settings or Profile \u2014 or just ask me here, like "change my name to Rahul" or "set my bio to ...".',
        "If contacts are not matching, verify Contact Permissions and run Sync inside Find Contacts."
      ],
      recentAi,
      seed
    );
  }
  if (/(link|url)/i.test(q) && !/(linked device|laptop|webhaxchat)/i.test(q)) {
    return hi ? "Chat ya group me koi bhi link tap karte hi seedha khul jayega \u2014 external links new tab me aur HAXCHAT invite links app ke andar." : "Just tap any link in chat or groups \u2014 external links open in a new tab and HAXCHAT invite links open right inside the app.";
  }
  if (/\bgif\b|\bgifs\b/i.test(q)) {
    return hi ? "Chat me GIF icon par tap karo, seedha GIF picker khul jayega. Wahan se ready GIF bhej sakte ho ya apna GIF upload kar sakte ho." : "Tap the GIF icon in chat to open the GIF picker directly \u2014 you can send quick GIFs or upload your own.";
  }
  if (/(photo|gallery|camera|image|pic|file|document|pdf|voice message|location|attach|size|mb|large)/i.test(q)) {
    if (/(fail|big|large|size|nahi|nhi|error|black)/i.test(q)) {
      return hi ? "File upload fail ho rahi hai to size check karo (videos max 50 MB). Camera black dikhe to browser lock icon se Camera Allow karke reload karo." : "If an upload fails, check the file size limit (up to 50 MB for videos). If camera is black, allow Camera access and reload.";
    }
    return hi ? "Gallery icon se seedha photos khulti hain aur Camera icon se turant photo click kar sakte ho. Baaki files/docs/location paperclip icon me milenge." : "The Gallery icon opens your photos directly and Camera takes a photo right away. Audio, docs, voice messages, and location are under the paperclip icon.";
  }
  if (/(story|stories|update|status|video upload|upload|playback|could not be played|codec|hevc|mention)/i.test(q)) {
    if (/(play|codec|hevc|error|nahi|nhi|fail)/i.test(q)) {
      return pickFresh(
        hi ? [
          "Video play na ho to app apne aap signed URL se retry karta hai. Phone ke HEVC videos desktop Chrome me nahi chalte \u2014 Open video tap karo ya H.264 MP4 upload karo.",
          'Agar Open video me bhi na chale to file corrupt ya bucket private ho sakti hai \u2014 "complaint: video playback error" likh do, Admin check kar dega.'
        ] : [
          "The app auto-retries with a signed URL if a video fails. HEVC clips may not decode in desktop Chrome \u2014 tap Open video or upload an H.264 MP4.",
          'If Open video also fails, type "complaint: video playback error" so Admin can inspect storage access.'
        ],
        recentAi,
        seed
      );
    }
    return hi ? "New Update se photo, video ya text lagao \u2014 24 ghante me auto-expire hota hai. Video background me upload hota hai aur progress Your updates me dikhega." : "Tap New Update to post a photo, video, or text (expires in 24h). Videos upload in the background with a progress card under Your updates.";
  }
  if (/(wallpaper|background|theme|dark|light)/i.test(q)) {
    return hi ? "Sabhi chats ka wallpaper aur Dark/Light theme Settings se badal sakte ho. Sirf ek chat ka wallpaper us chat ke menu/profile me milta hai." : "Change global wallpaper and Dark/Light theme in Settings, or customize one chat's wallpaper from its menu/profile.";
  }
  if (/(linked device|qr|laptop|webhaxchat|desktop|pc)/i.test(q)) {
    return hi ? "Laptop par /webhaxchat kholo aur phone ke Settings \u2192 Linked Devices se QR scan ya 8-char code se link kar lo." : "Open /webhaxchat on your laptop and approve it from Settings \u2192 Linked Devices using the QR or 8-character code.";
  }
  if (/(app lock|pin lock|\block\b)/i.test(q)) {
    return hi ? "App Lock PIN Settings me jaake on/off kar sakte ho." : "You can turn App Lock PIN on or off in Settings.";
  }
  if (/(notif|push|bar)/i.test(q)) {
    return hi ? "Settings \u2192 Notifications me push on karo aur phone/browser settings me Notifications Allow rakho. (Server par VAPID keys bhi set honi chahiye.)" : "Enable push in Settings \u2192 Notifications and allow it in your phone/browser settings. (Server VAPID keys also need to be set.)";
  }
  if (/(install|pwa|download|home screen)/i.test(q)) {
    return hi ? "Browser menu se Add to Home Screen / Install App dabao, ya /haxchatinstall khol lo." : "Tap Add to Home Screen / Install App in your browser menu, or visit /haxchatinstall.";
  }
  if (/(password|forgot|reset)/i.test(q)) {
    return hi ? "Login screen par Forgot Password dabao \u2014 email par reset/OTP aa jayega. Ek baar Spam folder bhi check kar lena." : "Tap Forgot Password on the login screen to get a reset email or OTP (check Spam too).";
  }
  if (/(otp|verify|login|sign in|signup|register|email|smtp|mail)/i.test(q)) {
    return hi ? "Verify karne ke liye email link ya 6-digit OTP use karo (password ya OTP kisi ko mat batana). Mail na aaye to Spam folder check karo ya batao." : "Use the email link or 6-digit OTP to verify (never share your password or OTP). Check Spam too if it is delayed.";
  }
  if (/(contact|number|phone|helpline|support email|call support)/i.test(q)) {
    return hi ? "Support contact: +91 7414935405 ya hackifypro@gmail.com." : "You can reach HackifyPro Support at +91 7414935405 or hackifypro@gmail.com.";
  }
  if (/(block|report|ban|unban|delete account|privacy|dpdp|grievance|complaint|feedback|admin)/i.test(q)) {
    return hi ? 'Block/report chat menu se hota hai. Complaint darj karni ho to yahin likh do "complaint: ...", main reference ID ke saath register kar dunga.' : 'Block or report from any chat menu. To file a complaint directly here, just type "complaint: ..." and I will create a tracking ID.';
  }
  const keywords = extractMeaningfulKeywords(msg);
  if (keywords) {
    return pickFresh(
      hi ? [
        `"${keywords}" ke bare me thoda aur batao \u2014 kis screen par ye ho raha hai aur phone par ho ya laptop par?`,
        `Samajh gaya "${keywords}" se related dikkat hai. Exact kya error ya issue dikh raha hai? Main solve karne ki koshish karunga, nahi to complaint darj kar dunga.`,
        `Achha, "${keywords}" wale part ke liye ek line me detail bata do \u2014 jaise kya click karne par kya hua?`
      ] : [
        `Could you tell me a bit more about "${keywords}" \u2014 which screen does it happen on, and are you on phone or laptop?`,
        `Got it, it's about "${keywords}". What exact behavior or error do you see? I can guide you or log a complaint for Admin.`,
        `To give the right fix for "${keywords}", share one quick detail: what happened right before this issue?`
      ],
      recentAi,
      seed
    );
  }
  return pickFresh(
    hi ? [
      "Haan batao, thoda detail me likho kya problem aa rahi hai \u2014 main step-by-step solve karunga.",
      "Main sun raha hoon! App ke kis feature me dikkat hai, batao.",
      "Koi issue hai ya kuch update karwana hai? Seedha batao, main yahin hoon."
    ] : [
      "Tell me a little more about what is happening and I will help fix it step by step.",
      "I am listening \u2014 which feature or screen is giving you trouble?",
      "Need help with an issue or a quick account change? Just let me know."
    ],
    recentAi,
    seed
  );
}

// api-src/support/_actions.ts
var ALLOWED_GRIEVANCE_CATEGORIES = /* @__PURE__ */ new Set([
  "privacy_issue",
  "incorrect_data",
  "consent_problem",
  "deletion_request",
  "security_incident",
  "other"
]);
var ALLOWED_FEEDBACK_CATEGORIES = /* @__PURE__ */ new Set([
  "general",
  "bug",
  "feature",
  "design",
  "performance",
  "other"
]);
var ALLOWED_NAV_ROUTES = /* @__PURE__ */ new Map([
  ["/app/chats", "Chats"],
  ["/app/calls", "Calls"],
  ["/app/updates", "Updates"],
  ["/app/groups", "Groups"],
  ["/app/communities", "Communities"],
  ["/app/channels", "Channels"],
  ["/app/contacts", "Contacts"],
  ["/app/profile", "Profile"],
  ["/app/settings", "Settings"],
  ["/app/settings/data-rights", "Data Rights"],
  ["/app/settings/privacy/grievance", "Complaints"],
  ["/app/linked-devices", "Linked Devices"],
  ["/app/blocked", "Blocked Users"],
  ["/app/feedback", "Feedback"],
  ["/haxchatinstall", "Install App"],
  ["/webhaxchat", "HAXCHAT Web"]
]);
function inferGrievanceCategory(text) {
  const q = text.toLowerCase();
  if (/(hack|security|spam|scam|phish|abuse|fraud|leak|unauthorized)/i.test(q)) return "security_incident";
  if (/(delete|remove account|data delete|erase)/i.test(q)) return "deletion_request";
  if (/(consent|permission|allow)/i.test(q)) return "consent_problem";
  if (/(wrong data|incorrect|galat data|galat detail)/i.test(q)) return "incorrect_data";
  if (/(privacy|block|report|unban|ban)/i.test(q)) return "privacy_issue";
  return "other";
}
function inferFeedbackCategory(text) {
  const q = text.toLowerCase();
  if (/(bug|crash|error|glitch|problem|kaam nahi|not working|fail)/i.test(q)) return "bug";
  if (/(feature|add|chahiye|naya|option|suggest)/i.test(q)) return "feature";
  if (/(design|ui|look|theme|color|layout)/i.test(q)) return "design";
  if (/(slow|fast|lag|speed|hang|performance)/i.test(q)) return "performance";
  return "general";
}
function extractRating(text) {
  const m = text.match(/\b([1-5])\s*(?:\/\s*5|star|stars|\*)/i);
  if (m) return Number(m[1]);
  if (/(best|awesome|mast|super|amazing|love|badhiya|bahut acha)/i.test(text)) return 5;
  if (/(good|nice|acha|accha|thik|theek)/i.test(text)) return 4;
  if (/(bad|bekar|worst|kharab|poor)/i.test(text)) return 2;
  return 4;
}
function buildValidComplaintFields(rawDetails) {
  const clean = rawDetails.trim().replace(/^[:\-\s,]+/, "").trim();
  const base = clean || "Support complaint submitted via Charlie AI chat.";
  const subject = (base.split(/[.\n!?]/)[0] || base).trim().slice(0, 100);
  const safeSubject = subject.length >= 4 ? subject : `Support Issue: ${subject || "General"}`.slice(0, 100);
  const description = base.length >= 15 ? base.slice(0, 1900) : `Complaint submitted via Help & Support chat: ${base}`.slice(0, 1900);
  return { subject: safeSubject, description };
}
function sanitizeCharlieAction(raw) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw;
  const type = typeof obj.type === "string" ? obj.type.trim() : "";
  switch (type) {
    case "file_complaint": {
      const catRaw = typeof obj.category === "string" ? obj.category.trim() : "other";
      const category = ALLOWED_GRIEVANCE_CATEGORIES.has(catRaw) ? catRaw : inferGrievanceCategory(`${String(obj.subject || "")} ${String(obj.description || "")}`);
      const rawDesc = typeof obj.description === "string" ? obj.description : String(obj.subject || "");
      const built = buildValidComplaintFields(rawDesc);
      const customSub = typeof obj.subject === "string" ? obj.subject.trim().slice(0, 120) : "";
      return {
        type: "file_complaint",
        category,
        subject: customSub.length >= 4 ? customSub : built.subject,
        description: built.description
      };
    }
    case "list_complaints":
      return { type: "list_complaints" };
    case "resolve_support": {
      const refRaw = typeof obj.referenceId === "string" ? obj.referenceId.trim().toUpperCase() : "";
      const validRef = /^HX-GRV-[A-Z0-9]+$/.test(refRaw) ? refRaw : void 0;
      return validRef ? { type: "resolve_support", referenceId: validRef } : { type: "resolve_support" };
    }
    case "reopen_support":
      return { type: "reopen_support" };
    case "submit_feedback": {
      const catRaw = typeof obj.category === "string" ? obj.category.trim() : "general";
      const category = ALLOWED_FEEDBACK_CATEGORIES.has(catRaw) ? catRaw : inferFeedbackCategory(String(obj.message || ""));
      const rawRating = typeof obj.rating === "number" && Number.isFinite(obj.rating) ? Math.round(obj.rating) : 4;
      const rating = Math.max(1, Math.min(5, rawRating));
      const msg = typeof obj.message === "string" ? obj.message.trim().slice(0, 2e3) : "";
      if (msg.length < 5) return null;
      return { type: "submit_feedback", category, rating, message: msg };
    }
    case "update_display_name": {
      const name = typeof obj.displayName === "string" ? obj.displayName.trim().slice(0, 60) : "";
      if (name.length < 2) return null;
      return { type: "update_display_name", displayName: name };
    }
    case "update_bio": {
      const bio = typeof obj.bio === "string" ? obj.bio.trim().slice(0, 200) : "";
      return { type: "update_bio", bio };
    }
    case "navigate": {
      const route = typeof obj.route === "string" ? obj.route.trim() : "";
      const allowedLabel = ALLOWED_NAV_ROUTES.get(route);
      if (!allowedLabel) return null;
      return { type: "navigate", route, label: allowedLabel };
    }
    case "show_my_info":
      return { type: "show_my_info" };
    default:
      return null;
  }
}
function extractActionMarker(rawText) {
  const match = rawText.match(/\[\[ACTION:(\{[\s\S]*?\})\]\]/);
  if (!match) return { cleanText: rawText.trim(), action: null };
  const cleanText = rawText.replace(match[0], "").trim();
  try {
    const parsed = JSON.parse(match[1]);
    return { cleanText, action: sanitizeCharlieAction(parsed) };
  } catch {
    return { cleanText, action: null };
  }
}
function detectCharlieAction(rawMessage) {
  const msg = (rawMessage || "").trim();
  if (!msg) return null;
  const q = msg.toLowerCase();
  if (/(reopen|dobara khol|phir se open|fir se open|wapas open|open again)/i.test(q)) {
    return {
      action: { type: "reopen_support" },
      hinglishReply: "Chat wapas open kar raha hoon.",
      englishReply: "Reopening your support chat now."
    };
  }
  if (/(mark\s+.*(solved|resolved|closed)|issue\s*(is\s*)?(solved|resolved|fixed)|complaint\s*(is\s*)?(solved|resolved|close|closed|band)|solve\s*ho\s*gaya|solved\s*ho\s*gaya|resolve\s*ho\s*gaya|thik\s*ho\s*gaya|theek\s*ho\s*gaya|fix\s*ho\s*gaya|band\s*kar\s*do|close\s+.*(ticket|chat|complaint|hx-grv-)|solve\s+hx-grv-)/i.test(q)) {
    const refMatch = msg.match(/\b(HX-GRV-[A-Z0-9]+)\b/i);
    return {
      action: {
        type: "resolve_support",
        ...refMatch ? { referenceId: refMatch[1].toUpperCase() } : {}
      },
      hinglishReply: "Badhiya! Main ise Solved mark kar raha hoon.",
      englishReply: "Awesome! Marking this as resolved now."
    };
  }
  if (/(complaint|complent|shikayat|grievance)/i.test(q) && /(status|check|list|show|dikha|bata|kitn|track|history|my\s+complaint|meri\s+complaint)/i.test(q)) {
    return {
      action: { type: "list_complaints" },
      hinglishReply: "Tumhari complaints check kar raha hoon\u2026",
      englishReply: "Checking your complaints now\u2026"
    };
  }
  if (/(open|khol|jao|le chal|show page|navigate)/i.test(q)) {
    const navMap = [
      [/(complaint|grievance|shikayat)/i, "/app/settings/privacy/grievance", "Complaints", "Complaints page khol raha hoon."],
      [/feedback/i, "/app/feedback", "Feedback", "Feedback page khol raha hoon."],
      [/(data\s*rights|delete\s*account)/i, "/app/settings/data-rights", "Data Rights", "Data Rights page khol raha hoon."],
      [/(linked\s*device|qr|webhaxchat)/i, "/app/linked-devices", "Linked Devices", "Linked Devices khol raha hoon."],
      [/(blocked|block\s*list)/i, "/app/blocked", "Blocked Users", "Blocked Users page khol raha hoon."],
      [/settings/i, "/app/settings", "Settings", "Settings page khol raha hoon."],
      [/(profile|account)/i, "/app/profile", "Profile", "Tumhara profile khol raha hoon."],
      [/(group|community|channel)/i, "/app/groups", "Groups", "Groups page khol raha hoon."],
      [/(update|story|stories|status)/i, "/app/updates", "Updates", "Updates page khol raha hoon."],
      [/call/i, "/app/calls", "Calls", "Calls page khol raha hoon."],
      [/contact/i, "/app/contacts", "Contacts", "Contacts page khol raha hoon."],
      [/chat/i, "/app/chats", "Chats", "Chats khol raha hoon."]
    ];
    for (const [re, route, label, hiText] of navMap) {
      if (re.test(q)) {
        return {
          action: { type: "navigate", route, label },
          hinglishReply: hiText,
          englishReply: `Here's the button to open ${label}.`
        };
      }
    }
  }
  if (/(complaint|complent|complain|shikayat|grievance|problem\s*darj|darj\s*kar|register\s*complaint|file\s*complaint)/i.test(q)) {
    const details = msg.replace(/^(please|pls|bhai|yaar|charlie|meri|mera|ek|new|file|register|submit|add|log|make|a|my|the)?\s*/gi, "").replace(/(complaint|complent|complain|shikayat|grievance|darj\s*karo?|kar\s*do|likh\s*do|register|file|submit|about|regarding)/gi, " ").replace(/^[:\-\s,]+/, "").replace(/\s+/g, " ").trim();
    if (details.length < 4) {
      return {
        action: { type: "navigate", route: "/app/settings/privacy/grievance", label: "Complaints" },
        hinglishReply: 'Bilkul! Bas yahin likh do problem kya hai (jaise: "complaint: video call connect nahi ho raha"), main turant darj kar dunga.',
        englishReply: 'Sure! Just write the issue right here (e.g. "complaint: video call is not connecting") and I will register it for you right away.'
      };
    }
    const built = buildValidComplaintFields(details);
    return {
      action: {
        type: "file_complaint",
        category: inferGrievanceCategory(details),
        subject: built.subject,
        description: built.description
      },
      hinglishReply: "Theek hai, tumhari complaint darj kar raha hoon\u2026",
      englishReply: "Got it, filing your complaint now\u2026"
    };
  }
  if (/(feedback|suggestion|sujhav|bug\s*report)/i.test(q)) {
    const cleaned = msg.replace(/^(send|submit|give|mera|my|ek)?\s*(feedback|suggestion|sujhav|bug\s*report)[:\-\s,]*/i, "").trim();
    if (cleaned.length >= 5) {
      return {
        action: {
          type: "submit_feedback",
          category: inferFeedbackCategory(cleaned),
          rating: extractRating(cleaned),
          message: cleaned.slice(0, 2e3)
        },
        hinglishReply: "Shukriya! Tumhara feedback save kar raha hoon\u2026",
        englishReply: "Thanks! Submitting your feedback now\u2026"
      };
    }
    return {
      action: { type: "navigate", route: "/app/feedback", label: "Feedback" },
      hinglishReply: 'Bilkul! Bas likh do "feedback: ..." ya neeche button se Feedback page khol lo.',
      englishReply: 'Sure! Just type "feedback: ..." here or open the Feedback page below.'
    };
  }
  const nameMatch = msg.match(
    /(?:change my name to|set my name to|update my name to|mera naam|my name to)\s+["']?([A-Za-z0-9 _.-]{2,40}?)["']?(?:\s+(?:rakh\s*do|kar\s*do|set\s*karo|update\s*karo|kardo))?[.!?]*$/i
  );
  if (nameMatch && /(change|set|update|rakh|kar\s*do|kardo)/i.test(q)) {
    const newName = nameMatch[1].trim();
    if (newName.length >= 2 && newName.length <= 60 && !/^(kya|kaun|what|who|hai)$/i.test(newName)) {
      return {
        action: { type: "update_display_name", displayName: newName },
        hinglishReply: `Tumhara display name "${newName}" kar raha hoon\u2026`,
        englishReply: `Updating your display name to "${newName}"\u2026`
      };
    }
  }
  const bioMatch = msg.match(
    /(?:change my bio to|set my bio to|update my bio to|mera bio(?:\s+likh\s*do|\s+set\s*karo|\s+rakh\s*do)?[:\s]+)\s*["']?(.{2,160}?)["']?(?:\s+(?:rakh\s*do|kar\s*do|kardo))?[.!?]*$/i
  );
  if (bioMatch && bioMatch[1].trim().length >= 2 && !/^(kya|what|kaise|how)$/i.test(bioMatch[1].trim())) {
    const newBio = bioMatch[1].trim().slice(0, 160);
    return {
      action: { type: "update_bio", bio: newBio },
      hinglishReply: "Tumhara bio update kar raha hoon\u2026",
      englishReply: "Updating your bio now\u2026"
    };
  }
  if (/(mera\s+(username|email|profile|account)|my\s+(username|email|account\s*info|profile\s*info))/i.test(q) && !/(change|update|reset|forgot|delete)/i.test(q)) {
    return {
      action: { type: "show_my_info" },
      hinglishReply: "Yeh rahi tumhari account details:",
      englishReply: "Here are your account details:"
    };
  }
  return null;
}

// api-src/support/_settings.ts
import { createClient as createClient4 } from "@supabase/supabase-js";
var APP_CONFIG_ID = "support_ai";
var CACHE_TTL_MS = 15e3;
var cached = null;
var fallbackState = {
  enabled: true,
  updatedAt: null,
  updatedBy: null,
  persisted: false
};
function getCandidateClients2() {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseUrl) return [];
  const candidates = getSupabaseAdminKeyCandidates().filter((c) => c.format !== "sb_publishable");
  return candidates.map(
    (c) => createClient4(cfg.supabaseUrl, c.value, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  );
}
async function getSupportAiGlobalSettings(forceFresh = false) {
  if (!forceFresh && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return cached.value;
  }
  try {
    const clients = getCandidateClients2();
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
    const clients = getCandidateClients2();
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
var GEMINI_TIMEOUT_MS = 9500;
var aiReplyUserLimiter = new SlidingWindowLimiter(45, 15 * 6e4);
var aiReplyAdminLimiter = new SlidingWindowLimiter(60, 15 * 6e4);
var aiReplyIpLimiter = new SlidingWindowLimiter(90, 15 * 6e4);
function shouldUseGoogleSearch(message) {
  const q = (message || "").toLowerCase();
  if (!q) return false;
  return /(google|search|latest|news|today|weather|price|who is|what is|nilesh|barela|hackifypro|website|github|aaj|kal|release|update news|meaning|translate|wikipedia)/i.test(q);
}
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
async function callGeminiInteraction(apiKey, model, prompt, useGoogleSearch = true) {
  const ai = createGeminiClient(apiKey);
  const runCall = async (withSearch) => {
    let timer;
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model,
          system_instruction: HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION,
          input: prompt,
          store: false,
          ...withSearch ? { tools: [{ type: "google_search" }] } : {}
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Gemini request timed out")), GEMINI_TIMEOUT_MS);
        })
      ]);
      const raw = (typeof interaction.output_text === "string" ? interaction.output_text : "").trim();
      return raw.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/`([^`\n]+)`/g, "$1").slice(0, 2e3);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  if (!useGoogleSearch) return runCall(false);
  try {
    return await runCall(true);
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (msg.includes("tool") || msg.includes("google_search") || msg.includes("unsupported") || msg.includes("invalid_argument")) {
      return runCall(false);
    }
    throw err;
  }
}
async function handler18(req, res) {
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
  const voiceMode = Boolean(body.voiceMode);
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
  const detectContextualAction = (latestMsg) => {
    const direct = detectCharlieAction(latestMsg);
    if (direct) return direct;
    if (/^(haan+|ha+|han+|yes+|yep|ok\s*kar\s*do|kar\s*do|kardo|please\s*do|bhej\s*do|register\s*kar\s*do)[\s!.,]*$/i.test(latestMsg.trim())) {
      const lastAi = [...history].reverse().find((h) => h.role === "ai")?.text || "";
      if (/complaint|grievance|shikayat/i.test(lastAi)) {
        const lastProblem = [...history].reverse().find((h) => h.role === "user" && h.text.trim().length >= 8)?.text || "";
        if (lastProblem) {
          return detectCharlieAction(`complaint: ${lastProblem}`);
        }
      }
    }
    return null;
  };
  const sanitizeForVoice = (raw) => {
    if (!voiceMode) return raw;
    return raw.replace(/https?:\/\/\S+/g, "").replace(/[`*_~#>]/g, "").replace(/[•→|]/g, ", ").replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").replace(/\s+/g, " ").replace(/\s+([,.;!?])/g, "$1").trim().slice(0, 420);
  };
  const sendFallbackReply = (reason) => {
    const lastUserMsg = message || [...history].reverse().find((h) => h.role === "user")?.text || "Hi";
    const detected = mode === "user_auto" ? detectContextualAction(lastUserMsg) : null;
    const isHi = /[\u0900-\u097f]|\b(hai|nahi|nhi|kaise|kya|mera|meri|mujhe|bhai|karo|kar|darj|shikayat|gaya|thik|theek|batao|kholo|khol|rakh|hua|haan)\b/i.test(lastUserMsg);
    const rawReply = detected ? isHi ? detected.hinglishReply : detected.englishReply : generateCharlieFallbackReply(lastUserMsg, history);
    const reply = sanitizeForVoice(rawReply) || rawReply;
    sendJson(res, 200, {
      reply,
      ...detected ? { action: detected.action } : {},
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
  const basePrompt = buildConversationPrompt(mode, message, history);
  const prompt = voiceMode ? `${basePrompt}

[VOICE CALL MODE: You are speaking LIVE on a phone call like a warm, friendly, real human support buddy named Charlie. Reply in 1 to 2 natural spoken sentences only. No URLs, no markdown, no bullets, no emojis, no robotic phrasing. Match the caller's language naturally (Hindi/Hinglish or English).]` : basePrompt;
  try {
    let usedModel = cfg.model;
    let reply = "";
    const useSearch = mode !== "admin_test" && shouldUseGoogleSearch(message);
    try {
      reply = await callGeminiInteraction(cfg.apiKey, cfg.model, prompt, useSearch);
    } catch (primaryErr) {
      const mappedPrimary = extractErrorStatusAndMessage(primaryErr);
      if (mappedPrimary.code === "model_not_found" && cfg.model !== FALLBACK_GEMINI_MODEL) {
        usedModel = FALLBACK_GEMINI_MODEL;
        reply = await callGeminiInteraction(cfg.apiKey, FALLBACK_GEMINI_MODEL, prompt, useSearch);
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
    const parsed = mode === "user_auto" ? extractActionMarker(reply) : { cleanText: reply, action: null };
    const finalAction = parsed.action || (mode === "user_auto" ? detectContextualAction(message)?.action ?? null : null);
    const spokenText = sanitizeForVoice(parsed.cleanText || reply) || (parsed.cleanText || reply);
    sendJson(res, 200, {
      reply: spokenText,
      ...finalAction ? { action: finalAction } : {},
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
async function handler19(req, res) {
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
async function handler20(req, res) {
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
  const parsedUrls = rawTurnUrls.split(/[,;\s]+/).map((u) => u.trim()).filter((u) => /^turns?:.+/i.test(u));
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
  "/api/health": handler8,
  "/api/otp/status": handler14,
  "/api/email/status": handler6,
  "/api/email/send": handler5,
  "/api/groups/invite": handler7,
  "/api/admin/broadcast-email": handler,
  "/api/admin/smtp-status": handler3,
  "/api/admin/smtp-config": handler2,
  "/api/hybrid/status": handler11,
  "/api/hybrid/mirror": handler10,
  "/api/hybrid/sync": handler12,
  "/api/hybrid/hard-delete": handler9,
  "/api/media/upload": handler13,
  "/api/cron/cleanup-updates": handler4,
  "/api/push/config": handler15,
  "/api/push/subscribe": handler17,
  "/api/push/send": handler16,
  "/api/support/ai-status": handler19,
  "/api/support/ai-reply": handler18,
  "/api/webrtc/ice-config": handler20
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
async function handler21(req, res) {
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
  handler21 as default
};
