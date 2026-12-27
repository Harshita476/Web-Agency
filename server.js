const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.ADMIN_PASSWORD;
const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.exec(`CREATE TABLE IF NOT EXISTS enquiries(id INTEGER PRIMARY KEY, name TEXT, email TEXT,
  service TEXT, message TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP)`);

const cafeApi = require('./cafe')(db);

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const page = (res, file) => send(res, 200, fs.readFileSync(path.join(__dirname, file)), 'text/html');
const hash = s => crypto.createHash('sha256').update(s).digest();
const isAdmin = req => {
  if (!PASSWORD) return false;
  const given = Buffer.from((req.headers.authorization || '').slice(6), 'base64').toString();
  return crypto.timingSafeEqual(hash(given), hash('admin:' + PASSWORD));
};

// Videos in public/videos. Range requests are needed for playback in Safari and on iPhones.
function video(req, res, name) {
  const file = path.join(__dirname, 'public', 'videos', name);
  fs.stat(file, (err, info) => {
    if (err || !info.isFile()) return send(res, 404, { error: 'Not found' });
    let start = 0, end = info.size - 1, code = 200;
    const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), end); }
      else start = Math.max(info.size - Number(range[2]), 0);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }); return res.end(); }
      code = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(code, headers);
    pipeline(fs.createReadStream(file, { start, end }), res, () => {});
  });
}

const hits = new Map();
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

async function create(req, res) {
  const ip = req.socket.remoteAddress;
  hits.set(ip, (hits.get(ip) || 0) + 1);
  if (hits.get(ip) > 20) return send(res, 429, { error: 'Too many messages. Try again in 10 minutes.' });
  if (!(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'Send JSON.' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10000) return send(res, 413, { error: 'Message is too long.' });
  }
  let d;
  try { d = JSON.parse(raw); } catch { return send(res, 400, { error: 'Invalid request.' }); }
  const get = (k, max) => String(d?.[k] ?? '').trim().slice(0, max);
  const name = get('name', 80), email = get('email', 120), service = get('service', 40), message = get('message', 2000);
  if (get('website', 10)) return send(res, 201, { ok: true }); // spam trap
  if (!name || !message || !/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { error: 'Add your name, a valid email and a message.' });
  db.prepare('INSERT INTO enquiries(name,email,service,message) VALUES(?,?,?,?)').run(name, email, service, message);
  send(res, 201, { ok: true });
}

http.createServer(async (req, res) => {
  try {
    const url = req.url.split('?')[0];
    if (req.method === 'GET' && url === '/') return page(res, 'public/index.html');
    const clip = req.method === 'GET' && url.match(/^\/videos\/([\w-]+\.mp4)$/);
    if (clip) return video(req, res, clip[1]);
    // Clearledger prototype and case study in public/
    const work = req.method === 'GET' && url.match(/^\/((?:clearledger|tasklane|imli)(?:-case-study)?|bloom-case-study|cafe|salon)\/((?:screens\/)?[\w-]+\.(html|png))$/);
    if (work) {
      const file = path.join(__dirname, 'public', work[1], work[2]);
      if (!fs.existsSync(file)) return send(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': work[3] === 'png' ? 'image/png' : 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      return pipeline(fs.createReadStream(file), res, () => {});
    }
    if (url.startsWith('/api/cafe/')) return await cafeApi(req, res);
    if (req.method === 'POST' && url === '/api/enquiries') return await create(req, res);
    if (url === '/admin' || url.startsWith('/api/')) {
      if (!isAdmin(req)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Studio inbox"' });
        return res.end('Sign in required');
      }
      if (req.method === 'GET' && url === '/admin') return page(res, 'admin.html');
      if (req.method === 'GET' && url === '/api/enquiries')
        return send(res, 200, db.prepare('SELECT * FROM enquiries ORDER BY id DESC').all());
      const m = url.match(/^\/api\/enquiries\/(\d+)$/);
      if (req.method === 'DELETE' && m && req.headers['x-admin'] === '1') {
        db.prepare('DELETE FROM enquiries WHERE id=?').run(Number(m[1]));
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}).listen(PORT, () => console.log(`Running on http://localhost:${PORT}` + (PASSWORD ? '' : ' (set ADMIN_PASSWORD to open /admin)')));
