// Side panel: routes, search, vehicle and stop details.
import { styleOf } from './scene/fleet.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const clock = (t) => new Date(t * 1000).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Toronto' });
const until = (t, now) => { const m = Math.round((t - now) / 60); return m < 1 ? 'Now' : m < 60 ? `${m} min` : clock(t); };
const FULL = { 0: 'Empty', 1: 'Many seats free', 2: 'A few seats free', 3: 'Standing room only', 4: 'Very crowded', 5: 'Full' };
const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });

export class UI {
  constructor({ net, fleet, actions, now }) {
    Object.assign(this, { net, fleet, actions, now }); this.query = ''; this.mode = null;
    this.panel = $('#panel'); this.list = $('#list'); this.detail = $('#detail');
    $('#search').addEventListener('input', (e) => { this.query = e.target.value.trim().toLowerCase(); this.renderList(); if (this.query) this.open(true); });
    $('#search').addEventListener('focus', () => this.open(true)); $('#grip').onclick = () => this.open(!this.panel.classList.contains('open'));
    document.querySelectorAll('.kinds button').forEach((b) => { b.onclick = () => { const k = b.dataset.kind; fleet.filter[k] = !fleet.filter[k]; b.setAttribute('aria-pressed', fleet.filter[k]); }; });
    this.panel.addEventListener('click', (e) => { const b = e.target.closest('[data-route],[data-stop],[data-vehicle],[data-act]'); if (!b) return; const d = b.dataset; if (d.route) actions.route(d.route); else if (d.stop) actions.stop(d.stop); else if (d.vehicle) actions.vehicle(d.vehicle, true); else actions[d.act](); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') actions.close(); if (e.key === '/' && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); $('#search').focus(); } });
  }
  open(on) { this.panel.classList.toggle('open', on); $('#grip').setAttribute('aria-expanded', on); }
  name(id) { return this.net.routes.get(id)?.name ?? ''; }
  badge(id) { return `<span class="num ${styleOf(id, this.net.routes.get(id)?.kind)}">${esc(id)}</span>`; }

  status(state, text) { const s = $('#status'); if (s.dataset.state !== state) s.dataset.state = state; const t = s.lastElementChild; if (t.textContent !== text) t.textContent = text; }

  renderList() {
    const n = this.fleet.counts(); $('[data-kind=streetcar] b').textContent = n.streetcar; $('[data-kind=bus] b').textContent = n.bus;
    const row = (id) => `<li><button class="row" data-route="${esc(id)}">${this.badge(id)}<span>${esc(this.name(id))}</span><small>${n.routes.get(id) ?? 0}</small></button></li>`; let html = '';
    if (!this.query) {
      const live = [...n.routes.keys()].sort(natural), sc = live.filter((r) => this.net.routes.get(r).kind === 'streetcar'), bus = live.filter((r) => this.net.routes.get(r).kind === 'bus');
      html = (sc.length ? '<li><h2>Streetcar routes</h2></li>' + sc.map(row).join('') : '') + (bus.length ? '<li><h2>Bus routes</h2></li>' + bus.map(row).join('') : '');
    } else {
      const q = this.query, routes = [...this.net.routes.values()].filter((r) => r.id.startsWith(q) || r.name.toLowerCase().includes(q)).sort((a, b) => (b.id === q) - (a.id === q) || natural(a.id, b.id)).slice(0, 12);
      const cars = /^\d{3,}$/.test(q) ? [...this.fleet.cars.values()].filter((c) => !c.gone && c.id.startsWith(q)).slice(0, 6) : [], words = q.split(/\s+/);
      const stops = q.length > 2 ? this.net.stops.filter((s) => s[5] === q || words.every((w) => s[1].toLowerCase().includes(w))).slice(0, 25) : [];
      if (routes.length) html += '<li><h2>Routes</h2></li>' + routes.map((r) => row(r.id)).join('');
      if (cars.length) html += '<li><h2>Vehicles</h2></li>' + cars.map((c) => `<li><button class="row" data-vehicle="${esc(c.id)}">${this.badge(c.route)}<span>${c.kind === 'streetcar' ? 'Streetcar' : 'Bus'} ${esc(c.id)}</span></button></li>`).join('');
      if (stops.length) html += '<li><h2>Stops</h2></li>' + stops.map((s) => `<li><button class="row" data-stop="${esc(s[0])}"><span class="num stop">${esc(s[5])}</span><span>${esc(s[1])}</span></button></li>`).join('');
      if (!html) html = '<li class="empty">Nothing found. Try a route number like 501, or a street name.</li>';
    }
    if (html !== this.html) { const y = this.list.scrollTop; this.list.innerHTML = this.html = html; this.list.scrollTop = y; }
  }

  #show(html) { $('#browse').hidden = true; this.detail.hidden = false; this.detail.innerHTML = html; }
  browse() { this.mode = null; clearInterval(this.timer); this.detail.hidden = true; $('#browse').hidden = false; this.renderList(); }

  route(id) {
    this.mode = 'route'; clearInterval(this.timer); const n = this.fleet.counts().routes.get(id) ?? 0, list = [...this.fleet.cars.values()].filter((c) => !c.gone && c.route === id).sort((a, b) => a.head.localeCompare(b.head));
    this.#show(`<div class="sign"><strong>${esc(id)}</strong><span>${esc(this.name(id))}</span>${CLOSE}</div><p class="facts"><b>${n}</b> ${n === 1 ? 'vehicle' : 'vehicles'} on this route now</p><div class="next" style="border:0">${list.map((c) => `<button class="row" data-vehicle="${esc(c.id)}"><span>${esc(headsign(c.head, id) || 'Destination not reported')}</span><small>${esc(c.id)}</small></button>`).join('') || '<p>No vehicles are running on this route right now.</p>'}</div>`);
  }

  vehicle(c) {
    this.mode = 'vehicle'; clearInterval(this.timer); const kind = c.type === 'streetcar' ? 'Streetcar' : c.type === 'artic' ? 'Articulated bus' : 'Bus';
    this.#show(`<div class="sign"><strong>${esc(c.route)}</strong><span>${esc(headsign(c.head, c.route) || this.name(c.route))}</span>${CLOSE}</div>
      <p class="facts">${kind} <b>${esc(c.id)}</b> <span id="speed"></span></p><div class="acts"><button data-act="follow" aria-pressed="false">Follow</button><button data-act="ride" aria-pressed="false">Ride along</button><button data-act="line">Route</button></div>
      <div class="next" style="--c:var(--${c.style})"><h2>Next stops</h2><div id="stops"><p>Loading</p></div></div>`);
    const load = async () => {
      try {
        const { next } = await (await fetch('/api/vehicle/' + encodeURIComponent(c.id))).json(), el = $('#stops'); if (!el) return; const now = this.now();
        el.innerHTML = next.length ? '<ol>' + next.map(([id, t]) => `<li><span>${esc(this.net.stopById.get(id)?.[1] ?? 'Stop ' + id)}</span><time>${until(t, now)}</time></li>`).join('') + '</ol>' : '<p>The TTC has no predictions for this vehicle right now.</p>';
      } catch { const el = $('#stops'); if (el) el.innerHTML = '<p>Could not load predictions. Trying again shortly.</p>'; }
    };
    load(); this.timer = setInterval(load, 15000);
  }
  vehicleTick(c) { const el = $('#speed'); if (!el) return; const occ = FULL[c.occ]; const t = `${c.state.speed < 0.7 ? 'stopped' : Math.round(c.state.speed * 3.6) + ' km/h'}${occ ? ', ' + occ.toLowerCase() : ''}`; if (el.textContent !== t) el.textContent = t; }
  camera(mode) { this.detail.querySelectorAll('[data-act=follow],[data-act=ride]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.act === mode)); }

  stop(id) {
    const s = this.net.stopById.get(id); if (!s) return; this.mode = 'stop'; clearInterval(this.timer);
    this.#show(`<div class="sign plain"><strong>${esc(s[1])}</strong><span>Stop ${esc(s[5])}</span>${CLOSE}</div><div class="next" style="border:0"><h2>Next arrivals</h2><div id="arr"><p>Loading</p></div></div>`);
    const load = async () => { try { const { arrivals } = await (await fetch('/api/stop/' + encodeURIComponent(id))).json(), el = $('#arr'); if (el) el.innerHTML = arrivals.map((a) => `<button class="row" data-vehicle="${esc(a.id)}">${this.badge(a.r)}<span>${esc(headsign(a.h, a.r) || this.name(a.r))}</span><small>${until(a.t, this.now())}</small></button>`).join('') || '<p>No arrivals predicted right now.</p>'; } catch { const el = $('#arr'); if (el) el.innerHTML = '<p>Could not load arrivals. Trying again shortly.</p>'; } };
    load(); this.timer = setInterval(load, 15000);
  }
}
const CLOSE = '<button class="close" data-act="close" aria-label="Back to all routes"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15" /></svg></button>';
/** "East - 501 Queen towards Neville Park" -> "Queen towards Neville Park" */
export const headsign = (h, route) => (h || '').replace(/^(North|South|East|West|Northbound|Southbound|Eastbound|Westbound)\s*-\s*/i, '').replace(new RegExp(`^${route}[A-Z]?\\s+`), (m) => (/[A-Z]/.test(m) ? m.trim() + ' ' : ''));
