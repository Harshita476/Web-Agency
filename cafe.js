// Imli & Oak café API. Uses Supabase when SUPABASE_URL and SUPABASE_KEY are set, otherwise the local SQLite file.
const crypto = require('node:crypto');

const MENU = [
  ['chai','Drinks','Tamarind courtyard chai',90,1,'Slow-boiled with ginger and cardamom.','cup','#b9773f'],
  ['coffee','Drinks','South Indian filter coffee',120,1,'Frothed tumbler to tumbler.','cup','#6b3f26'],
  ['cooler','Drinks','Imli mint cooler',160,1,'Tamarind, jaggery, mint and black salt.','glass','#8a4b24'],
  ['poha','Breakfast','Kanda poha',150,1,'Peanuts, curry leaf, lime.','bowl','#e8b923'],
  ['eggs','Breakfast','Masala omelette on sourdough',240,0,'Three eggs, green chilli, coriander.','plate','#efc44a'],
  ['dosa','Breakfast','Ghee podi dosa',210,1,'Crisp, with sambar and two chutneys.','plate','#d8953a'],
  ['vada','Small plates','Vada pav sliders',220,1,'Three, with dry garlic chutney.','plate','#c67a2c'],
  ['tikka','Small plates','Charred paneer tikka',320,1,'Hung curd and mustard oil.','plate','#d4572c'],
  ['wings','Small plates','Gunpowder chicken wings',360,0,'Curry leaf butter.','plate','#a8322a'],
  ['khichdi','Mains','Millet khichdi bowl',330,1,'Foxtail millet, ghee, papad.','bowl','#c9a43a'],
  ['curry','Mains','Malvani fish curry and rice',460,0,'Coconut, kokum, red rice.','bowl','#c2491f'],
  ['pizza','Mains','Wood-fired makhani pizza',420,1,'Tomato makhani, basil, mozzarella.','plate','#c8452c'],
  ['kulfi','Sweets','Saffron pistachio kulfi',180,1,'On a stick, the old way.','glass','#e9a93a'],
  ['cake','Sweets','Jaggery date cake',220,0,'Warm, with cream.','plate','#7a4321']
].map(([id,cat,name,price,veg,desc,art,col]) => {
  const drink = cat === 'Drinks', sweet = cat === 'Sweets';
  return { id, cat, name, price, veg, desc, art, col,
    sizes: drink ? [['Regular',0],['Large',40]] : [['Single',0],['Sharing',Math.round(price * .6)]],
    adds: drink ? [['Jaggery',10],['Oat milk',40]] : sweet ? [['Extra cream',40],['Pistachios',60]] : [['Extra chutney',30],['Cheese',60],['Butter pav',50]],
    spice: drink || sweet ? [] : ['Mild','Medium','Hot'] };
});
const TABLES = { 1:2, 2:2, 3:4, 4:4, 5:2, 6:6, 7:4, 8:6 };
const SLOTS = ['09:00','10:30','12:30','13:30','16:00','17:30','19:00','20:00','21:00'];
const EVENTS = [ // weekly; weekday 0 = Sunday
  { id:'jazz', name:'Courtyard jazz evening', weekday:5, time:'19:00', price:500, seats:12 },
  { id:'pot', name:'Kulhad pottery morning', weekday:6, time:'10:00', price:1200, seats:8 },
  { id:'millet', name:'Cooking with millets', weekday:0, time:'11:00', price:900, seats:10 }
];
const STAGES = ['Received','Preparing','Ready','Collected'];

/* India time, whatever timezone the server runs in */
const ist = (days = 0) => new Date(Date.now() + 19800000 + days * 86400000).toISOString();
const today = () => ist().slice(0, 10);
const upcoming = () => EVENTS.map(e => {
  let n = 1;
  while (new Date(ist(n)).getUTCDay() !== e.weekday) n++;
  return { ...e, date: ist(n).slice(0, 10), key: e.id + '@' + ist(n).slice(0, 10) };
});

class Taken extends Error {}
class Bad extends Error { constructor(message, code = 400) { super(message); this.code = code; } }

/* Storage: find(table, {column: value | [values]}), insert, update, remove */
function sqlite(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS cafe_bookings(id INTEGER PRIMARY KEY, token TEXT, day TEXT, slot TEXT, table_no INTEGER, guests INTEGER, name TEXT, phone TEXT, note TEXT, status TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS cafe_one_per_table ON cafe_bookings(day, slot, table_no) WHERE status <> 'Cancelled';
  CREATE TABLE IF NOT EXISTS cafe_orders(id INTEGER PRIMARY KEY, token TEXT, name TEXT, phone TEXT, mode TEXT, table_no INTEGER, pay TEXT, items TEXT, total INTEGER, status TEXT);
  CREATE TABLE IF NOT EXISTS cafe_seats(id INTEGER PRIMARY KEY, token TEXT, event_key TEXT, seat_no INTEGER, UNIQUE(event_key, seat_no));
  CREATE TABLE IF NOT EXISTS cafe_soldout(id INTEGER PRIMARY KEY, dish TEXT UNIQUE);`);
  const where = q => {
    const vals = [], parts = Object.entries(q).map(([k, v]) => {
      const list = [].concat(v); vals.push(...list);
      return list.length ? `${k} IN (${list.map(() => '?')})` : '0';
    });
    return [parts.length ? ' WHERE ' + parts.join(' AND ') : '', vals];
  };
  const guard = fn => { try { return fn(); } catch (e) { if (/UNIQUE/.test(e.message)) throw new Taken(); throw e; } };
  return {
    async find(t, q = {}) { const [w, v] = where(q); return db.prepare(`SELECT * FROM ${t}${w} ORDER BY id DESC LIMIT 200`).all(...v); },
    async insert(t, row) {
      const k = Object.keys(row);
      const r = guard(() => db.prepare(`INSERT INTO ${t}(${k}) VALUES(${k.map(() => '?')})`).run(...Object.values(row)));
      return { id: Number(r.lastInsertRowid), ...row };
    },
    async update(t, id, patch) { guard(() => db.prepare(`UPDATE ${t} SET ${Object.keys(patch).map(k => k + '=?')} WHERE id=?`).run(...Object.values(patch), id)); },
    async remove(t, q) { const [w, v] = where(q); if (w) db.prepare(`DELETE FROM ${t}${w}`).run(...v); }
  };
}

function supabase(url, key) {
  const headers = { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key; // older service_role keys
  const query = q => Object.entries(q).map(([k, v]) => k + '=' + encodeURIComponent(
    Array.isArray(v) ? `in.(${v.map(x => JSON.stringify(String(x))).join(',')})` : `eq.${v}`));
  async function call(method, path, body) {
    const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (r.status === 409) throw new Taken();
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
    const text = await r.text();
    return text ? JSON.parse(text) : [];
  }
  return {
    find: (t, q = {}) => call('GET', `${t}?${[...query(q), 'order=id.desc', 'limit=200'].join('&')}`),
    insert: async (t, row) => (await call('POST', t, row))[0],
    update: (t, id, patch) => call('PATCH', `${t}?id=eq.${id}`, patch),
    remove: (t, q) => call('DELETE', `${t}?${query(q).join('&')}`)
  };
}

module.exports = function cafe(localDb, env = process.env) {
  const cloud = env.SUPABASE_URL && env.SUPABASE_KEY;
  const store = cloud ? supabase(env.SUPABASE_URL, env.SUPABASE_KEY) : sqlite(localDb);
  const hash = s => crypto.createHash('sha256').update(String(s)).digest();
  const isStaff = req => !!env.STAFF_PASSWORD && crypto.timingSafeEqual(hash(req.headers['x-staff'] || ''), hash(encodeURIComponent(env.STAFF_PASSWORD)));

  const hits = new Map();
  setInterval(() => hits.clear(), 10 * 60 * 1000).unref();
  const limit = (req, kind, max) => {
    const ip = req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress;
    const k = kind + ip;
    hits.set(k, (hits.get(k) || 0) + 1);
    if (hits.get(k) > max) throw new Bad('Too many requests. Try again in 10 minutes.', 429);
  };
  const body = async req => {
    if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new Bad('Send JSON.', 415);
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 10000) throw new Bad('Request is too large.', 413); }
    let d;
    try { d = JSON.parse(raw); } catch { throw new Bad('Invalid request.'); }
    if (!d || typeof d !== 'object') throw new Bad('Invalid request.');
    return d;
  };
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const person = d => {
    const name = text(d.name, 60), phone = text(d.phone, 10);
    if (!name) throw new Bad('Enter your name.');
    if (!/^\d{10}$/.test(phone)) throw new Bad('Enter a 10-digit mobile number.');
    return { name, phone };
  };
  const tokenOf = d => {
    if (!/^[a-f0-9]{32}$/.test(d.token || '')) throw new Bad('Reload the page and try again.');
    return d.token;
  };
  const when = (date, slot) => {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !SLOTS.includes(slot) || date < today() || date > ist(30).slice(0, 10)) throw new Bad('Pick a date in the next 30 days and a listed time.');
    if (date === today() && slot <= ist().slice(11, 16)) throw new Bad('That time has passed. Pick a later one.');
  };
  const takenTables = async (day, slot) => (await store.find('cafe_bookings', { day, slot })).filter(b => b.status !== 'Cancelled').map(b => b.table_no);
  const orderOut = o => ({ ...o, items: JSON.parse(o.items), token: undefined });

  async function route(req, path, params) {
    const get = req.method === 'GET', post = req.method === 'POST';
    if (get && path === 'menu') {
      const events = upcoming();
      const seats = await store.find('cafe_seats', { event_key: events.map(e => e.key) });
      return { menu: MENU, slots: SLOTS, out: (await store.find('cafe_soldout')).map(r => r.dish),
        events: events.map(e => ({ ...e, left: e.seats - seats.filter(s => s.event_key === e.key).length })) };
    }
    if (get && path === 'tables') return { taken: await takenTables(params.get('date'), params.get('slot')) };

    if (post && path === 'bookings') {
      limit(req, 'book', 10);
      const d = await body(req), token = tokenOf(d), who = person(d);
      const day = text(d.date, 10), slot = text(d.slot, 5), table_no = Number(d.table), guests = Number(d.guests);
      when(day, slot);
      if (!Number.isInteger(guests) || guests < 1 || !(guests <= TABLES[table_no])) throw new Bad('That table does not fit your group.');
      try {
        const b = await store.insert('cafe_bookings', { token, day, slot, table_no, guests, ...who, note: text(d.note, 200), status: 'Booked' });
        return { id: b.id };
      } catch (e) { if (e instanceof Taken) throw new Bad('That table was just taken. Pick another.', 409); throw e; }
    }

    if (post && path === 'orders') {
      limit(req, 'order', 10);
      const d = await body(req), token = tokenOf(d), who = person(d);
      if (!Array.isArray(d.items) || !d.items.length || d.items.length > 30) throw new Bad('Your cart is empty.');
      const out = (await store.find('cafe_soldout')).map(r => r.dish);
      const items = d.items.map(l => { // prices are worked out here, never taken from the browser
        const m = MENU.find(x => x.id === l?.id);
        const idx = (v, list) => Number.isInteger(v) && v >= 0 && v < list.length;
        const list = [...new Set([].concat(l?.adds ?? []))];
        const size = m && idx(l.size, m.sizes) ? m.sizes[l.size] : null, adds = list.map(i => m && idx(i, m.adds) ? m.adds[i] : null);
        if (!m || !size || adds.some(a => !a) || !Number.isInteger(l.qty) || l.qty < 1 || l.qty > 10) throw new Bad('Your cart has an invalid item. Remove it and add it again.');
        if (out.includes(m.id)) throw new Bad(m.name + ' has sold out. Remove it to continue.', 409);
        return { id: m.id, name: m.name, qty: l.qty, price: m.price + size[1] + adds.reduce((s, a) => s + a[1], 0),
          extra: [size[0], ...adds.map(a => a[0]), idx(l.spice, m.spice) ? m.spice[l.spice] : ''].filter(Boolean).join(', ') };
      });
      const mode = d.mode === 'Dine in' ? 'Dine in' : 'Pickup';
      const table_no = mode === 'Dine in' ? Number(d.table) : null;
      if (mode === 'Dine in' && !TABLES[table_no]) throw new Bad('Enter your table number, 1 to 8.');
      const sum = items.reduce((s, l) => s + l.price * l.qty, 0);
      const o = await store.insert('cafe_orders', { token, ...who, mode, table_no, pay: d.pay === 'UPI' ? 'UPI (simulated)' : 'At counter',
        items: JSON.stringify(items), total: sum + Math.round(sum * .05), status: 'Received' });
      return { id: o.id };
    }

    if (post && path === 'seats') {
      limit(req, 'seat', 20);
      const d = await body(req), token = tokenOf(d), e = upcoming().find(e => e.key === d.event);
      if (!e) throw new Bad('That event is no longer open.');
      for (let tries = 0; tries < 5; tries++) {
        const all = await store.find('cafe_seats', { event_key: e.key });
        if (all.filter(s => s.token === token).length >= 4) throw new Bad('Four seats per guest is the limit.');
        const used = new Set(all.map(s => s.seat_no));
        const seat_no = Array.from({ length: e.seats }, (_, i) => i + 1).find(n => !used.has(n));
        if (!seat_no) throw new Bad('This event is full.', 409);
        try { await store.insert('cafe_seats', { token, event_key: e.key, seat_no }); return { ok: true }; }
        catch (err) { if (!(err instanceof Taken)) throw err; }
      }
      throw new Bad('Lots of people are booking. Try again.', 409);
    }

    // A guest's own records, found by the random token kept in their browser
    if (post && ['mine','cancel','release'].includes(path)) {
      const d = await body(req), token = tokenOf(d);
      if (path === 'release') { await store.remove('cafe_seats', { token, event_key: text(d.event, 40) }); return { ok: true }; }
      if (path === 'cancel') {
        const [b] = await store.find('cafe_bookings', { token, id: Number(d.id) || 0 });
        if (!b || b.status !== 'Booked') throw new Bad('That booking cannot be cancelled.');
        await store.update('cafe_bookings', b.id, { status: 'Cancelled' });
        return { ok: true };
      }
      const [orders, bookings, seats] = await Promise.all(['cafe_orders','cafe_bookings','cafe_seats'].map(t => store.find(t, { token })));
      return { orders: orders.map(orderOut), bookings: bookings.map(b => ({ ...b, token: undefined })), seats: seats.map(s => s.event_key) };
    }

    if (path.startsWith('staff')) {
      if (!isStaff(req)) { limit(req, 'login', 20); throw new Bad('Wrong staff password.', 401); }
      if (get && path === 'staff') {
        const [orders, bookings] = await Promise.all([
          store.find('cafe_orders', { status: STAGES.slice(0, 3) }), store.find('cafe_bookings', { status: 'Booked' })]);
        return { orders: orders.map(orderOut), bookings: bookings.filter(b => b.day >= today()).map(b => ({ ...b, token: undefined })) };
      }
      const d = await body(req);
      if (post && path === 'staff/order') {
        const [o] = await store.find('cafe_orders', { id: Number(d.id) || 0 });
        const next = STAGES[STAGES.indexOf(o?.status) + 1];
        if (!o || !next) throw new Bad('That order cannot move further.');
        await store.update('cafe_orders', o.id, { status: next });
        return { ok: true };
      }
      if (post && path === 'staff/seat') { await store.update('cafe_bookings', Number(d.id) || 0, { status: 'Seated' }); return { ok: true }; }
      if (post && path === 'staff/soldout') {
        if (!MENU.some(m => m.id === d.dish)) throw new Bad('Unknown dish.');
        if (d.out) { try { await store.insert('cafe_soldout', { dish: d.dish }); } catch (e) { if (!(e instanceof Taken)) throw e; } }
        else await store.remove('cafe_soldout', { dish: d.dish });
        return { ok: true };
      }
    }
    throw new Bad('Not found', 404);
  }

  return async (req, res) => {
    const [url, query] = req.url.split('?');
    const reply = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try { reply(200, await route(req, url.slice('/api/cafe/'.length), new URLSearchParams(query))); }
    catch (e) {
      if (e instanceof Bad) return reply(e.code, { error: e.message });
      console.error(e);
      reply(500, { error: 'The café server had a problem. Please try again.' });
    }
  };
};
