import { WebSocketServer } from 'ws';
const wss = new WebSocketServer({ port: 7777 });
const subs = new Map(); // ws -> Map(subId, filters)
const events = [];
const match = (e, f) => (!f.kinds || f.kinds.includes(e.kind)) && Object.entries(f).every(([k, v]) => !k.startsWith('#') || (e.tags || []).some(t => t[0] === k.slice(1) && v.includes(t[1])));
wss.on('connection', ws => {
  subs.set(ws, new Map());
  ws.on('close', () => subs.delete(ws));
  ws.on('message', d => {
    let m; try { m = JSON.parse(d); } catch { return; }
    if (m[0] === 'EVENT') { const e = m[1]; events.push(e); ws.send(JSON.stringify(['OK', e.id, true, ''])); for (const [w, s] of subs) for (const [id, fs] of s) if (fs.some(f => match(e, f))) w.send(JSON.stringify(['EVENT', id, e])); }
    else if (m[0] === 'REQ') { const [, id, ...fs] = m; subs.get(ws).set(id, fs); for (const e of events) if (fs.some(f => match(e, f))) ws.send(JSON.stringify(['EVENT', id, e])); ws.send(JSON.stringify(['EOSE', id])); }
    else if (m[0] === 'CLOSE') subs.get(ws).delete(m[1]);
  });
});
console.log('relay up');
