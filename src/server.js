import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

loadEnv(path.join(rootDir, '.env'));

const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 8099),
  onebotAccessToken: process.env.ONEBOT_ACCESS_TOKEN || '',
  onebotSecret: process.env.ONEBOT_SECRET || '',
  napcatApiBase: trimSlash(process.env.NAPCAT_API_BASE || 'http://127.0.0.1:3000'),
  napcatApiToken: process.env.NAPCAT_API_TOKEN || '',
  replyPrivate: parseBool(process.env.REPLY_PRIVATE, true),
  replyGroup: parseBool(process.env.REPLY_GROUP, true),
  requireAtInGroup: parseBool(process.env.REQUIRE_AT_IN_GROUP, true),
  commandPrefix: process.env.COMMAND_PREFIX || '',
  ignoreSelf: parseBool(process.env.IGNORE_SELF, true),
  allowedUserIds: csvSet(process.env.ALLOWED_USER_IDS || ''),
  allowedGroupIds: csvSet(process.env.ALLOWED_GROUP_IDS || ''),
  backendMode: process.env.BACKEND_MODE || 'http-json',
  backendUrl: process.env.BACKEND_URL || 'http://127.0.0.1:8787/chat',
  backendAuthBearer: process.env.BACKEND_AUTH_BEARER || '',
  backendCommand: process.env.BACKEND_COMMAND || '',
  dataDir: path.resolve(rootDir, process.env.DATA_DIR || './data'),
  logLevel: process.env.LOG_LEVEL || 'info'
};

fs.mkdirSync(config.dataDir, { recursive: true });
const sessionStorePath = path.join(config.dataDir, 'sessions.json');
const sessionStore = loadJson(sessionStorePath, {});

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/healthz') {
      return json(res, 200, { ok: true, service: 'autos-napcat-bridge' });
    }

    if (req.method === 'POST' && req.url === '/onebot/events') {
      const bodyBuffer = await readBody(req);
      if (!checkAccessToken(req, config.onebotAccessToken)) {
        return json(res, 401, { ok: false, error: 'invalid access token' });
      }
      if (!checkSignature(req, bodyBuffer, config.onebotSecret)) {
        return json(res, 401, { ok: false, error: 'invalid signature' });
      }

      let event;
      try {
        event = JSON.parse(bodyBuffer.toString('utf8') || '{}');
      } catch {
        return json(res, 400, { ok: false, error: 'invalid json' });
      }

      json(res, 200, { ok: true });
      handleOneBotEvent(event).catch((err) => {
        log('error', 'event handling failed', err?.stack || String(err));
      });
      return;
    }

    json(res, 404, { ok: false, error: 'not found' });
  } catch (err) {
    log('error', 'server error', err?.stack || String(err));
    json(res, 500, { ok: false, error: 'internal error' });
  }
});

server.listen(config.port, config.host, () => {
  log('info', `bridge listening on http://${config.host}:${config.port}`);
});

async function handleOneBotEvent(event) {
  if (!event || event.post_type !== 'message') return;

  const messageType = event.message_type;
  const senderId = String(event.user_id || '');
  const selfId = String(event.self_id || '');
  const groupId = event.group_id ? String(event.group_id) : null;

  if (config.ignoreSelf && senderId && selfId && senderId === selfId) return;
  if (!senderId) return;
  if (!isAllowed(senderId, groupId)) return;

  const parsed = parseMessage(event.message, selfId);
  const text = (parsed.text || '').trim();
  if (!text) return;

  if (messageType === 'private') {
    if (!config.replyPrivate) return;
    const sessionId = getOrCreateSessionId(`private:${senderId}`, `qq:private:${senderId}`);
    const reply = await callBackend({
      sessionId,
      senderId,
      chatType: 'private',
      groupId: null,
      text,
      isAt: false,
      rawEvent: event
    });
    if (reply) await sendPrivateMsg(senderId, reply);
    return;
  }

  if (messageType === 'group') {
    if (!config.replyGroup || !groupId) return;

    const byPrefix = config.commandPrefix && text.startsWith(config.commandPrefix);
    const finalText = byPrefix ? text.slice(config.commandPrefix.length).trim() : text;
    const shouldReply = config.requireAtInGroup ? (parsed.isAt || byPrefix) : true;
    if (!shouldReply || !finalText) return;

    const sessionId = getOrCreateSessionId(`group:${groupId}:user:${senderId}`, `qq:group:${groupId}:user:${senderId}`);
    const reply = await callBackend({
      sessionId,
      senderId,
      chatType: 'group',
      groupId,
      text: finalText,
      isAt: parsed.isAt,
      rawEvent: event
    });
    if (reply) await sendGroupMsg(groupId, reply);
  }
}

function isAllowed(senderId, groupId) {
  if (config.allowedUserIds.size > 0 && !config.allowedUserIds.has(senderId)) return false;
  if (groupId && config.allowedGroupIds.size > 0 && !config.allowedGroupIds.has(groupId)) return false;
  return true;
}

function getOrCreateSessionId(key, fallback) {
  if (!sessionStore[key]) {
    sessionStore[key] = fallback;
    saveJson(sessionStorePath, sessionStore);
  }
  return sessionStore[key];
}

async function callBackend(payload) {
  log('info', 'backend request', `${payload.chatType} ${payload.senderId} ${payload.groupId || ''} ${payload.text.slice(0, 120)}`);

  if (config.backendMode === 'http-json') {
    const response = await fetch(config.backendUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.backendAuthBearer ? { authorization: `Bearer ${config.backendAuthBearer}` } : {})
      },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`backend http ${response.status}: ${text}`);
    }
    const data = await response.json();
    return normalizeReply(data?.reply || data?.text || '');
  }

  if (config.backendMode === 'command') {
    if (!config.backendCommand.trim()) throw new Error('BACKEND_COMMAND is empty');
    return await runCommandBackend(config.backendCommand, payload);
  }

  throw new Error(`unsupported BACKEND_MODE: ${config.backendMode}`);
}

function runCommandBackend(command, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, cwd: rootDir, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (buf) => { stdout += buf.toString('utf8'); });
    child.stderr.on('data', (buf) => { stderr += buf.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`command backend exit ${code}: ${stderr}`));
      resolve(normalizeReply(stdout.trim()));
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

async function sendPrivateMsg(userId, message) {
  await callOneBotApi('/send_private_msg', { user_id: Number(userId), message });
}

async function sendGroupMsg(groupId, message) {
  await callOneBotApi('/send_group_msg', { group_id: Number(groupId), message });
}

async function callOneBotApi(apiPath, payload) {
  const response = await fetch(`${config.napcatApiBase}${apiPath}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.napcatApiToken ? { authorization: `Bearer ${config.napcatApiToken}` } : {})
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`onebot api ${apiPath} failed ${response.status}: ${text}`);
  }
  return response.json().catch(() => ({}));
}

function parseMessage(message, selfId) {
  const segments = Array.isArray(message) ? message : typeof message === 'string' ? [{ type: 'text', data: { text: message } }] : [];
  let text = '';
  let isAt = false;

  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') continue;
    if (seg.type === 'text') text += seg?.data?.text || '';
    else if (seg.type === 'at') {
      const qq = String(seg?.data?.qq || '');
      if (!selfId || qq === selfId || qq === 'all') isAt = true;
    }
  }

  return { text: cleanText(text), isAt };
}

function cleanText(text) {
  return String(text || '').replace(/\u2005/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeReply(text) {
  return String(text || '').trim().slice(0, 4000);
}

function checkAccessToken(req, expected) {
  if (!expected) return true;
  const auth = req.headers['authorization'] || '';
  return auth === `Bearer ${expected}` || auth === `Token ${expected}`;
}

function checkSignature(req, bodyBuffer, secret) {
  if (!secret) return true;
  const sig = req.headers['x-signature'] || '';
  const mac = 'sha1=' + crypto.createHmac('sha1', secret).update(bodyBuffer).digest('hex');
  return safeEqual(String(sig), mac);
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function parseBool(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function csvSet(value) {
  const items = String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set(items);
}

function trimSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function loadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function log(level, ...args) {
  const order = { error: 0, warn: 1, info: 2, debug: 3 };
  if ((order[level] ?? 2) > (order[config.logLevel] ?? 2)) return;
  console.log(new Date().toISOString(), `[${level}]`, ...args);
}
