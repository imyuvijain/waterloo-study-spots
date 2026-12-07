// Preview of the live site (web/js/app.js) with a "no class != unlocked" note and shared "Locked?"
// reports. Modules that are unchanged are imported from the live site's js/ folder.
import {
  torontoParts, busyNow, nextBusy, freeForMinutes, formatMinutes,
} from '../../js/availability.js';
import { initLayers } from '../../js/layers.js?v=day1';
import { cleanManifest, photosFor, stepIndex } from '../../js/photos.js';
import { cleanSizes, capacityLabel, CAPACITY_NOTE } from '../../js/capacity.js';
import { FALLBACK_BUILDING_NAMES } from '../../js/studyspots.js';
import { placeLabels } from '../../js/labels.js';
import { isOnCampus, nearestBuildings, walkLabel } from '../../js/nearby.js';
import { dayOptions, shortDay, weekdayName, whenPhrase } from '../../js/days.js';
import { cleanReports, withPending, sinkLocked, lockedLine } from './locks.js';
import { fetchReports, sendReport, clearReport } from './locks-api.js';

// This page lives in demo/; data and photos are shared with the live site one folder up.
const ROOT = '../';

/* ---------- constants ---------- */
const MAP_CENTER = [43.4729, -80.5489]; // only used if no building has coordinates
const MAP_ZOOM = 16;
const CAMPUS_RADIUS_KM = 3; // buildings farther than this from the median building are "away from campus"
const CORE_RADIUS_KM = 1; // the initial view fits buildings within this distance of the median building
const STRIP_START = 7 * 60, STRIP_END = 22 * 60;
const COLOR_NONE = [232, 234, 236], COLOR_ALL = [30, 122, 79];
// Phones: the rooms panel and About this site are bottom sheets over the map.
const PHONE = window.matchMedia('(max-width: 819px)');
const phone = () => PHONE.matches;

/* ---------- state ---------- */
const state = {
  data: null,
  rooms: [],
  roomsByBuilding: new Map(),
  live: true, // false once a day or time is picked
  dateStr: null, // the picked Toronto day, today or one of the next six
  minutes: 0,
  minFree: 'all', // 'all' | 0 | 30 | 60 | 120
  selected: null, // building code
  nearby: null, // [lat, lng] of the last on-campus location fix while the "Near you" list is open
  highlightRoom: null,
  photos: new Map(), // room id -> { views, thumb }, from data/room_photos.json (optional)
  sizes: new Map(), // room id -> estimated seats, from data/room_sizes.json (optional)
};

const $ = (id) => document.getElementById(id);

/* ---------- "Locked?" reports, shared through the worker in worker/ (see locks-api.js) ---------- */
const locks = {
  server: new Map(), // room id -> epoch ms of the latest report, as last read from the API
  pending: new Map(), // room id -> { at, seq }: this tab's changes not yet confirmed (at null = marked open)
  seq: 0,
  key: '',
};
const lockReports = () => withPending(locks.server, locks.pending);

function takeServerReports(raw) {
  locks.server = cleanReports(raw, Date.now());
  const key = JSON.stringify([...locks.server]);
  const changed = key !== locks.key;
  locks.key = key;
  return changed;
}

async function refreshLocks() {
  const res = await fetchReports();
  if (res != null && takeServerReports(res)) render({ keepFocus: true });
}

// Optimistic: show the change at once, then tell the server. If the server can't be reached the
// change stays in this tab only, and nothing is shown about it.
async function setLocked(roomId, locked) {
  const seq = ++locks.seq;
  locks.pending.set(roomId, { at: locked ? Date.now() : null, seq });
  render();
  // The row moves (reported rooms sink to the bottom); keep keyboard focus on its control, or on the
  // panel if the row no longer has one (a busy room marked open).
  ($('panel').querySelector(`.room[data-room="${CSS.escape(roomId)}"] .lock-btn`) || $('panel')).focus({ preventScroll: true });
  const res = await (locked ? sendReport(roomId) : clearReport(roomId));
  if (res == null) return;
  takeServerReports(res);
  if (locks.pending.get(roomId)?.seq === seq) locks.pending.delete(roomId);
  render({ keepFocus: true });
}

function lockButton(room, locked) {
  return h('button', {
    type: 'button', class: 'lock-btn',
    'aria-label': locked ? `Report ${room.id} as locked` : `${room.id} is open: clear the locked report`,
    onclick: (e) => { e.stopPropagation(); setLocked(room.id, locked); },
    onkeydown: (e) => e.stopPropagation(),
  }, locked ? 'Locked?' : "It's open");
}

// "No class" is not "unlocked": a quiet reminder above each room list.
function lockNote() {
  return h('p', { class: 'panel-fine' },
    `Shows halls with no class scheduled ${state.live ? 'right now' : 'at this time'}. Some may still be locked.`);
}

/* ---------- tiny DOM helper ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/* ---------- time ---------- */
function torontoToDate(dateStr, minutes) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const want = Date.UTC(y, m - 1, d) + minutes * 60000;
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = torontoParts(new Date(t));
    const [py, pm, pd] = p.dateStr.split('-').map(Number);
    t += want - (Date.UTC(py, pm - 1, pd) + p.minutes * 60000);
  }
  return new Date(t);
}

function currentDate() {
  return state.live ? new Date() : torontoToDate(state.dateStr, state.minutes);
}

function syncFromNow() {
  const p = torontoParts(new Date());
  state.dateStr = p.dateStr;
  state.minutes = p.minutes;
}

const prettyDay = shortDay;

// "now", "at 11:00", "tomorrow at 11:00", "on Wed 2 Dec at 11:00"
function whenText() {
  return whenPhrase({ ...state, todayStr: torontoParts(new Date()).dateStr });
}

/* ---------- schedule helpers (date-range aware, mirrors availability.js semantics) ---------- */
function activeIntervals(room, dateStr, weekday) {
  const list = room.busy?.[weekday] || [];
  return list.filter((iv) => (!iv[2] || iv[2] <= dateStr) && (!iv[3] || dateStr <= iv[3]));
}

function roomStatus(room, date) {
  const busy = busyNow(room, date);
  if (busy) return { free: false, busy, minsFree: 0, until: busy.end };
  const mins = freeForMinutes(room, date);
  const nx = nextBusy(room, date);
  return { free: true, busy: null, minsFree: mins, until: nx ? nx.start : null, next: nx };
}

function passes(status) {
  if (state.minFree === 'all') return true;
  if (!status.free) return false;
  return status.minsFree === null || status.minsFree >= state.minFree;
}

function fmtDuration(mins) {
  if (mins < 60) return `${mins} min`;
  const hh = Math.floor(mins / 60), mm = mins % 60;
  return mm ? `${hh} h ${mm} min` : `${hh} h`;
}

/* ---------- data loading ---------- */
async function loadJson(url) {
  const res = await fetch(ROOT + url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function loadData() {
  let real = null, realErr = null;
  try {
    real = await loadJson('data/rooms.json');
  } catch (e) {
    realErr = e;
  }
  if (real && Array.isArray(real.rooms) && real.rooms.length > 0) return real;
  console.info('rooms.json has no rooms (%s); falling back to rooms.demo.json', realErr ? realErr.message : 'empty');
  const demo = await loadJson('data/rooms.demo.json');
  demo.demo = true;
  return demo;
}

/* ---------- map ---------- */
let map, bLayers = new Map(); // code -> {shape, label, hasPoly}
let layers = null; // optional map layers (libraries, study spots), see layers.js
let campusBounds = null, campusCenter = null, mapMoved = false;
const offCampus = new Map(); // code -> km from campus centre

function kmBetween(a, b) {
  const rad = Math.PI / 180, dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}

// Work out which class-hosting buildings form the main campus (everything within CAMPUS_RADIUS_KM of
// the median building) and which are satellites (Cambridge, Stratford, Kitchener...).
function computeCampus() {
  const pts = Object.entries(state.data.buildings || {})
    .filter(([code, b]) => b.lat != null && b.lng != null && state.roomsByBuilding.has(code));
  if (!pts.length) return;
  const med = (arr) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  const mid = [med(pts.map(([, b]) => b.lat)), med(pts.map(([, b]) => b.lng))];
  const within = (km) => pts.filter(([, b]) => kmBetween(mid, [b.lat, b.lng]) <= km);
  let core = within(CORE_RADIUS_KM);
  if (core.length < 3) core = within(CAMPUS_RADIUS_KM);
  const pad = (b) => (b.polygon && b.polygon.length ? b.polygon.map(([lng, lat]) => [lat, lng]) : [[b.lat, b.lng]]);
  campusBounds = L.latLngBounds(core.flatMap(([, b]) => pad(b)));
  campusCenter = campusBounds.getCenter();
  for (const [code, b] of pts) {
    const km = kmBetween(mid, [b.lat, b.lng]);
    if (km > CAMPUS_RADIUS_KM) offCampus.set(code, km);
  }
}

function fitCampus({ animate = false } = {}) {
  if (!campusBounds) { map.setView(MAP_CENTER, MAP_ZOOM); return; }
  map.fitBounds(campusBounds, { padding: [16, 16], maxZoom: 17, animate });
  mapMoved = false;
}

function lerpColor(r) {
  const c = COLOR_NONE.map((a, i) => Math.round(a + (COLOR_ALL[i] - a) * r));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function polygonCenter(coords) {
  let la = 0, lo = 0;
  for (const [lng, lat] of coords) { la += lat; lo += lng; }
  return [la / coords.length, lo / coords.length];
}

function initMap() {
  computeCampus();
  map = L.map('map', { center: campusCenter || MAP_CENTER, zoom: MAP_ZOOM, zoomControl: true, maxZoom: 19, zoomSnap: 0.25 });
  // Phones get a shorter attribution (OSM credit kept, Leaflet's own prefix dropped) so it fits beside the key.
  const prefix = map.attributionControl.options.prefix;
  const syncAttribution = () => map.attributionControl.setPrefix(phone() ? false : prefix);
  syncAttribution();
  PHONE.addEventListener('change', syncAttribution);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  for (const [code, b] of Object.entries(state.data.buildings || {})) {
    if (b.lat == null || b.lng == null) continue;
    let shape, center = [b.lat, b.lng];
    const hasPoly = Array.isArray(b.polygon) && b.polygon.length >= 3;
    if (hasPoly) {
      shape = L.polygon(b.polygon.map(([lng, lat]) => [lat, lng]), { weight: 1, color: '#5f6368', fillOpacity: 0.8 });
    } else {
      shape = L.circleMarker(center, { radius: 11, weight: 1, color: '#5f6368', fillOpacity: 0.85 });
    }
    shape.on('click', () => selectBuilding(code, { pan: false }));
    shape.addTo(map);

    const label = L.marker(center, {
      keyboard: true,
      riseOnHover: true,
      icon: L.divIcon({ className: hasPoly ? 'bl-wrap' : 'bl-wrap pt', html: '', iconSize: [0, 0] }),
    });
    label.on('click', () => selectBuilding(code, { pan: false }));
    label.addTo(map);
    // Leaflet's own Enter-to-click on markers did not fire reliably in Chromium, so handle keys here.
    label.getElement()?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectBuilding(code, { pan: false }); }
    });
    bLayers.set(code, { shape, label, hasPoly });
  }

  fitCampus();
  addLocateControl();
  addLegend();
  const sync = () => {
    $('map').classList.toggle('zoom-far', map.getZoom() < 15);
    $('map').classList.toggle('zoom-near', map.getZoom() >= 17);
    declutterLabels();
  };
  map.on('zoomend', sync);
  sync();
  // fitCampus() resets this flag after its own (synchronous) zoom, so only later moves count.
  map.on('dragstart zoomstart', () => { mapMoved = true; });
  let rt;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => { map.invalidateSize(); if (!mapMoved) fitCampus(); }, 150);
  });
}

/* ---------- "locate me" (asks for location only when the button is pressed) ---------- */
const LOCATE_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/><path d="M8 0.5v2.5M8 13v2.5M0.5 8h2.5M13 8h2.5" stroke="currentColor" stroke-width="1.5"/></svg>';

function addLocateControl() {
  let me = null, msgTimer;
  const box = L.DomUtil.create('div', 'locate');
  const btn = L.DomUtil.create('button', 'locate-btn', box);
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Near you: show my location and free rooms close by');
  btn.title = 'Show my location and free rooms close by';
  const label = h('span', null, 'Near you');
  btn.innerHTML = LOCATE_SVG;
  btn.append(label);
  const setBusy = (on) => {
    btn.classList.toggle('busy', on);
    btn.setAttribute('aria-busy', String(on));
    label.textContent = on ? 'Locating\u2026' : 'Near you';
    msg.classList.toggle('sr-only', on); // the button says it; screen readers still hear the status
  };
  const msg = L.DomUtil.create('p', 'locate-msg', box);
  msg.setAttribute('role', 'status');
  const say = (text, ms = 5000) => {
    clearTimeout(msgTimer);
    msg.textContent = text;
    if (text && ms) msgTimer = setTimeout(() => { msg.textContent = ''; }, ms);
  };
  L.DomEvent.disableClickPropagation(box);
  L.DomEvent.on(btn, 'click', (e) => {
    L.DomEvent.preventDefault(e);
    if (btn.classList.contains('busy')) return;
    setBusy(true);
    say('Finding your location', 0);
    map.locate({ setView: false, enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  });
  map.on('locationfound', (e) => {
    setBusy(false);
    me?.remove();
    me = L.layerGroup([
      L.circle(e.latlng, { radius: e.accuracy, weight: 1, color: '#1a5fd0', fillColor: '#1a5fd0', fillOpacity: 0.08, interactive: false }),
      L.circleMarker(e.latlng, { radius: 6, weight: 2, color: '#fff', fillColor: '#1a5fd0', fillOpacity: 1, interactive: false }),
    ]).addTo(map);
    const here = [e.latlng.lat, e.latlng.lng];
    if (isOnCampus(here, classBuildings())) {
      say('');
      showNearby(here);
      return;
    }
    // Off campus: a list of far-away buildings isn't useful, so just say so and leave the map alone.
    const km = campusCenter ? kmBetween([campusCenter.lat, campusCenter.lng], here) : 0;
    say(km >= 2 ? `You're not on campus (about ${Math.round(km)} km away).` : "You're not on campus.");
    if (state.nearby) { state.nearby = null; render(); }
  });
  map.on('locationerror', (e) => {
    setBusy(false);
    say(e.code === 1 ? 'Location is blocked for this site.' : "Couldn't find your location.");
  });
  // Bottom right (above the attribution) is easier to reach with a thumb on a phone.
  const where = () => (phone() ? 'bottomright' : 'topleft');
  const Ctl = L.Control.extend({ options: { position: where() }, onAdd: () => box });
  const ctl = new Ctl().addTo(map);
  PHONE.addEventListener('change', () => ctl.setPosition(where()));
}

function addLegend() {
  const Ctl = L.Control.extend({
    options: { position: 'bottomleft' },
    onAdd: () => h('p', { class: 'map-legend' },
      h('span', { class: 'wide-only' }, 'Greener = more rooms free. Labels show free/total.'),
      h('span', { class: 'narrow-only' }, 'Greener = more free. Labels: free/total')),
  });
  new Ctl().addTo(map);
}

function updateMap() {
  const date = currentDate();
  for (const [code, l] of bLayers) {
    const rooms = state.roomsByBuilding.get(code) || [];
    let match = 0;
    for (const r of rooms) { const s = roomStatus(r, date); if (s.free && passes(s)) match++; }
    const total = rooms.length;
    const ratio = total ? match / total : 0;
    const sel = state.selected === code;
    l.shape.setStyle({
      fillColor: lerpColor(ratio),
      color: sel ? '#1a1a1a' : '#5f6368',
      weight: sel ? 3 : 1,
      dashArray: match === 0 ? '4 4' : null,
      fillOpacity: match === 0 ? 0.5 : 0.82,
    });
    if (sel) l.shape.bringToFront();
    const name = state.data.buildings[code].name || code;
    const txt = `${code}: ${match} of ${total} rooms free`;
    l.shape.unbindTooltip();
    l.shape.bindTooltip(`${name} - ${match} of ${total} free`, { sticky: true });
    const el = l.label.getElement();
    if (el) {
      el.setAttribute('title', txt);
      el.setAttribute('aria-label', txt);
      el.setAttribute('role', 'button');
      el.classList.toggle('sel', sel);
      el.classList.toggle('none', match === 0);
      el.replaceChildren(h('span', { class: 'bl' }, h('b', null, code), h('span', { class: 'bl-n' }, `${match}/${total}`)));
    }
  }
  declutterLabels();
}

// Hide labels that would overlap a more important one (the open building first, then buildings with
// more rooms). They come back as you zoom in; every building stays tappable through its shape.
function declutterLabels() {
  if (!map) return;
  const items = [];
  for (const [code, l] of bLayers) {
    const el = l.label.getElement(), bl = el?.firstElementChild;
    if (!bl) continue;
    const r = bl.getBoundingClientRect();
    if (!r.width) continue;
    const priority = state.selected === code ? 1e9 : (state.roomsByBuilding.get(code)?.length || 0);
    items.push({ id: code, el, priority, box: { x: r.left, y: r.top, w: r.width, h: r.height } });
  }
  const show = placeLabels(items);
  for (const it of items) it.el.classList.toggle('bl-hide', !show.has(it.id));
}

/* ---------- strip (day timeline for one room) ---------- */
function strip(room, dateStr, weekday, minutes) {
  const span = STRIP_END - STRIP_START;
  const pct = (m) => `${(Math.min(Math.max(m, STRIP_START), STRIP_END) - STRIP_START) / span * 100}%`;
  const el = h('div', { class: 'strip', 'aria-hidden': 'true' });
  for (const iv of activeIntervals(room, dateStr, weekday)) {
    const [s, e] = iv;
    if (e <= STRIP_START || s >= STRIP_END) continue;
    const a = Math.max(s, STRIP_START), b = Math.min(e, STRIP_END);
    const seg = h('i', { class: 'seg', title: `${formatMinutes(s)}-${formatMinutes(e)} ${iv[4] || ''}`.trim() });
    seg.style.left = pct(a);
    seg.style.width = `${(b - a) / span * 100}%`;
    el.append(seg);
  }
  if (minutes >= STRIP_START && minutes <= STRIP_END) {
    const t = h('b', { class: 'tick' });
    t.style.left = pct(minutes);
    el.append(t);
  }
  return el;
}

/* ---------- estimated capacity ---------- */
function capacityTag(room) {
  const label = capacityLabel(state.sizes, room.id);
  return label ? h('span', { class: 'cap-est', title: CAPACITY_NOTE }, label) : null;
}

/* ---------- room photos ---------- */
function photoButton(room) {
  const p = photosFor(state.photos, room.id);
  if (!p) return null;
  const btn = h('button', {
    type: 'button', class: 'room-photo', 'aria-label': `View photos of ${room.id}`,
    onclick: (e) => { e.stopPropagation(); openPhotos(room, btn); },
    onkeydown: (e) => e.stopPropagation(), // keep Enter/Space on the button from triggering the row
  }, h('img', { src: ROOT + p.thumb, alt: '', loading: 'lazy', decoding: 'async' }));
  return btn;
}

function openPhotos(room, opener) {
  const p = photosFor(state.photos, room.id);
  if (!p) return;
  const bName = state.data.buildings[room.building]?.name || room.building;
  let idx = 0;
  const dlg = h('dialog', { class: 'photo-dialog', 'aria-label': `Photos of ${room.id}` });
  const img = h('img', { class: 'photo-big', alt: '' });
  const cap = h('p', { class: 'photo-cap' });
  const tabs = h('div', { class: 'photo-tabs', role: 'group', 'aria-label': 'Photo view' });
  const show = (i) => {
    idx = stepIndex(i, p.views.length, 0);
    const v = p.views[idx];
    img.src = ROOT + v.src;
    img.alt = `${v.label}, ${room.id}`;
    cap.textContent = `${v.label}${p.views.length > 1 ? ` (${idx + 1} of ${p.views.length})` : ''}`;
    [...tabs.children].forEach((b, j) => b.setAttribute('aria-pressed', String(j === idx)));
  };
  p.views.forEach((v, i) => tabs.append(h('button', { type: 'button', class: 'photo-tab', onclick: () => show(i) }, v.label)));
  dlg.append(
    h('div', { class: 'photo-head' },
      h('div', null, h('h2', null, room.id), h('p', { class: 'room-bldg' }, bName, capacityLabel(state.sizes, room.id) ? ` · ${capacityLabel(state.sizes, room.id)}` : '')),
      h('button', { type: 'button', class: 'photo-close', 'aria-label': 'Close photos', onclick: () => dlg.close() }, '\u00d7')),
    h('div', { class: 'photo-stage' }, img),
    cap, p.views.length > 1 ? tabs : null,
    h('p', { class: 'photo-src' }, 'Photos: UW Instructional Technologies and Media Services.'));
  dlg.addEventListener('keydown', (e) => {
    if (p.views.length < 2) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); show(stepIndex(idx, p.views.length, 1)); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(stepIndex(idx, p.views.length, -1)); }
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // click on the backdrop
  dlg.addEventListener('close', () => { dlg.remove(); if (opener?.isConnected) opener.focus({ preventScroll: true }); });
  document.body.append(dlg);
  show(0);
  dlg.showModal();
}

/* ---------- room row ---------- */
function roomRow(room, status, ctx, lockedAt) {
  const locked = lockedAt != null;
  const free = status.free;
  let detail;
  if (free) {
    detail = status.until == null ? 'Free for the rest of the day'
      : `Free until ${formatMinutes(status.until)} (${fmtDuration(status.minsFree)})`;
  } else {
    detail = `Busy until ${formatMinutes(status.until)}`;
  }
  const li = h('li', { class: `room ${free ? 'is-free' : 'is-busy'}${locked ? ' is-locked' : ''}`, 'data-room': room.id },
    h('div', { class: 'room-head' },
      h('span', { class: 'room-id' }, room.room, capacityTag(room)),
      h('span', { class: 'badge' }, free ? 'Free' : 'Busy'),
    ),
    h('p', { class: 'room-detail' }, h('span', null, detail), free && !locked ? lockButton(room, true) : null),
    locked ? h('p', { class: 'lock-line' }, h('span', null, lockedLine(lockedAt)), lockButton(room, false)) : null,
    !free && status.busy?.label ? h('p', { class: 'room-class' }, `In class: ${status.busy.label}`) : null,
    free && status.next?.label ? h('p', { class: 'room-class' }, `Next: ${status.next.label} at ${formatMinutes(status.next.start)}`) : null,
    strip(room, ctx.dateStr, ctx.weekday, ctx.minutes),
  );
  const photo = photoButton(room);
  if (photo) { li.classList.add('has-photo'); li.append(photo); }
  return li;
}

function axis() {
  const hours = [8, 12, 16, 20];
  const span = STRIP_END - STRIP_START;
  const el = h('div', { class: 'axis', 'aria-hidden': 'true' });
  for (const hr of hours) {
    const s = h('span', null, String(hr));
    s.style.left = `${(hr * 60 - STRIP_START) / span * 100}%`;
    el.append(s);
  }
  return el;
}

/* ---------- panel (only shown while a building or library is open) ---------- */
function renderPanel() {
  const panel = $('panel');
  const date = currentDate();
  const parts = torontoParts(date);
  const ctx = { dateStr: parts.dateStr, weekday: parts.weekday, minutes: parts.minutes };
  let kids = [];
  if (layers?.selectedLibrary()) kids = layers.libraryView();
  else if (state.selected) kids = buildingView(date, ctx);
  else if (state.nearby) kids = nearbyView(date);
  if (!kids.length) { panel.replaceChildren(); return; }
  const [title, ...rest] = kids.filter(Boolean);
  panel.replaceChildren(
    h('div', { class: 'panel-head' }, h('span', { class: 'grab', 'aria-hidden': 'true' }), title,
      h('button', { type: 'button', class: 'panel-close', 'aria-label': 'Close', title: 'Close', onclick: closePanel }, '×')),
    ...rest);

  if (state.highlightRoom) {
    const row = [...panel.querySelectorAll('.room')].find((n) => n.dataset.room === state.highlightRoom);
    if (row) {
      row.classList.add('flash');
      row.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    state.highlightRoom = null;
  }
}

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let closing = null;
function closePanel() {
  const panel = $('panel');
  // On a phone, slide the sheet down first (unless the user prefers less motion).
  if (phone() && !panel.hidden && !reducedMotion()) {
    if (closing) return;
    const was = selectionKey();
    panel.classList.add('closing');
    closing = setTimeout(() => {
      closing = null;
      panel.classList.remove('closing');
      panel.style.transform = '';
      if (selectionKey() === was) closePanelNow();
    }, 200);
    return;
  }
  closePanelNow();
}

function closePanelNow() {
  const hadFocus = $('panel').contains(document.activeElement);
  state.selected = null;
  state.nearby = null;
  layers?.clearLibrary();
  render();
  if (hadFocus) $('map').focus({ preventScroll: true });
}

const selectionKey = () => (layers?.selectedLibrary() ? `lib:${layers.selectedLibrary()}` : state.selected || (state.nearby ? 'near' : ''));

// Pixels at the bottom of the map hidden under the rooms sheet (phones only; on wider screens the
// panel sits beside the map instead).
function sheetCover() {
  const panel = $('panel');
  if (!map || !phone() || panel.hidden) return 0;
  return Math.max(0, map.getSize().y - panel.offsetTop);
}

// Map centre that puts `ll` in the middle of the part of the map you can see at zoom `z`.
function centerFor(ll, z) {
  const cover = sheetCover();
  return cover ? map.unproject(map.project(ll, z).add([0, cover / 2]), z) : L.latLng(ll);
}

// If `ll` is off screen or under the sheet, pan just enough to bring it to the middle of the clear area.
function keepVisible(ll) {
  const size = map.getSize(), bottom = size.y - sheetCover(), pt = map.latLngToContainerPoint(ll);
  const mx = Math.min(48, size.x * 0.1), my = Math.min(48, bottom * 0.15);
  if (pt.x < mx || pt.x > size.x - mx || pt.y < my || pt.y > bottom - my) {
    map.panBy([pt.x - size.x / 2, pt.y - bottom / 2], { animate: !reducedMotion() });
  }
}

// Show or hide the panel. On wide screens the map is resized without panning, so what is on screen
// stays put; whenever the selection changes and it ends up under the panel/sheet, pan to it.
let lastSel = '';
function syncPanel() {
  const open = !!(state.selected || layers?.selectedLibrary() || state.nearby);
  const panel = $('panel');
  const key = selectionKey();
  const changed = key !== lastSel;
  lastSel = key;
  if (panel.hidden !== !open) {
    panel.hidden = !open;
    document.body.classList.toggle('has-panel', open);
    if (map) map.invalidateSize({ pan: false });
  }
  if (!map || !open || !changed) return;
  const ll = state.selected ? bLayers.get(state.selected)?.label.getLatLng() : layers?.selectedLibLatLng();
  if (ll) keepVisible(ll);
}

// Phones: drag a sheet's header (matching `handle`) down to dismiss it. Plain pointer events, no library.
function dragToClose(sheet, handle, close, busy) {
  let id = null, y0 = 0, t0 = 0, dy = 0;
  sheet.addEventListener('pointerdown', (e) => {
    if (!phone() || id !== null || busy() || !e.target.closest(handle) || e.target.closest('button, a')) return;
    id = e.pointerId; y0 = e.clientY; t0 = performance.now(); dy = 0;
    sheet.setPointerCapture(id);
    sheet.classList.add('dragging');
  });
  sheet.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    dy = Math.max(0, e.clientY - y0);
    sheet.style.transform = dy ? `translateY(${dy}px)` : '';
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null;
    sheet.classList.remove('dragging');
    const fast = dy > 24 && dy / Math.max(1, performance.now() - t0) > 0.5;
    if (dy > Math.min(120, sheet.offsetHeight / 3) || fast) close();
    else sheet.style.transform = '';
  };
  sheet.addEventListener('pointerup', end);
  sheet.addEventListener('pointercancel', end);
}

function initSheet() {
  dragToClose($('panel'), '.panel-head', closePanel, () => !!closing);
}

/* ---------- About this site: a modal dialog, drawn as a bottom sheet on phones ---------- */
function initInfo() {
  const dlg = $('info'), btn = $('info-btn');
  let shutting = null;
  const finish = () => {
    clearTimeout(shutting);
    shutting = null;
    dlg.classList.remove('closing');
    dlg.style.transform = '';
    if (dlg.open) dlg.close();
  };
  const close = () => {
    if (!dlg.open || shutting) return;
    // On a phone, slide the sheet down first (unless the user prefers less motion).
    if (phone() && !reducedMotion()) {
      dlg.classList.add('closing');
      shutting = setTimeout(finish, 200);
    } else finish();
  };
  btn.addEventListener('click', () => {
    if (dlg.open) return;
    setFiltersOpen(false);
    dlg.showModal();
    dlg.scrollTop = 0;
  });
  $('info-close').addEventListener('click', close);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); }); // Esc
  // A tap on the backdrop lands on the dialog itself, outside its box.
  dlg.addEventListener('click', (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
  });
  dlg.addEventListener('close', () => btn.focus({ preventScroll: true }));
  dragToClose(dlg, '.info-head', close, () => !!shutting);
}

function buildingView(date, ctx) {
  const code = state.selected;
  const b = state.data.buildings[code] || {};
  const bName = b.name || FALLBACK_BUILDING_NAMES[code];
  const rooms = (state.roomsByBuilding.get(code) || []).slice()
    .sort((a, c) => a.room.localeCompare(c.room, 'en', { numeric: true }));
  // Free rooms first; room-number order within each group (sort is stable). Rooms reported locked go last.
  const reports = lockReports();
  const rows = sinkLocked(rooms.map((r) => ({ r, s: roomStatus(r, date) }))
    .sort((a, c) => Number(c.s.free) - Number(a.s.free)), (x) => reports.has(x.r.id));
  const freeCount = rows.filter((x) => x.s.free).length;
  const shown = rows.filter((x) => passes(x.s));
  const title = h('h2', { class: 'panel-title' }, h('span', { class: 'code' }, code), bName && bName !== code ? ` ${bName}` : '');
  const out = [
    state.nearby ? h('div', { class: 'panel-title-wrap' },
      h('button', { type: 'button', class: 'back-link', onclick: backToNearby }, '\u2039 Near you'), title) : title,
    h('p', { class: 'panel-sub' }, rows.length
      ? `${freeCount} of ${rows.length} rooms free${state.minFree !== 'all' && state.minFree > 0 ? `; ${shown.length} free for ${fmtDuration(state.minFree)}+` : ''}`
      : 'No timetabled classrooms are listed for this building.'),
    rows.length ? lockNote() : null,
    layers?.buildingSpots(code),
  ];
  if (offCampus.has(code)) {
    out.push(h('p', { class: 'far-note' }, `About ${Math.round(offCampus.get(code))} km from the main Waterloo campus.`));
  }
  if (!rows.length) {
    // nothing to list: the study spots above are the useful part
  } else if (!shown.length) {
    out.push(h('p', { class: 'empty' }, 'No rooms match this filter at this time. Try "All" under Filters, or a different time.'));
  } else {
    out.push(axis(), h('ul', { class: 'rooms' }, shown.map(({ r, s }) => roomRow(r, s, ctx, reports.get(r.id)))));
  }
  return out;
}

/* ---------- "Near you": opened by a location fix on campus ---------- */
let _classBuildings;
// Buildings with timetabled rooms and coordinates, in the shape nearby.js expects.
function classBuildings() {
  _classBuildings ||= Object.entries(state.data.buildings || {})
    .filter(([code, b]) => b.lat != null && b.lng != null && state.roomsByBuilding.has(code))
    .map(([code, b]) => ({ code, lat: b.lat, lng: b.lng, polygon: b.polygon }));
  return _classBuildings;
}

function matchingRooms(code, date) {
  const out = [];
  for (const r of state.roomsByBuilding.get(code) || []) {
    const s = roomStatus(r, date);
    if (s.free && passes(s)) out.push({ r, s });
  }
  return out;
}

let nearbyShown = []; // building codes in the list on screen, for fitting the map around them

function nearbyView(date) {
  const found = new Map();
  const list = nearestBuildings(state.nearby, classBuildings(), {
    keep: (code) => { const m = matchingRooms(code, date); found.set(code, m); return m.length > 0; },
  });
  nearbyShown = list.map((x) => x.code);
  const dur = state.minFree !== 'all' && state.minFree > 0 ? ` for ${fmtDuration(state.minFree)}+` : '';
  const when = ` ${whenText()}`;
  const out = [
    h('h2', { class: 'panel-title' }, 'Near you'),
    h('p', { class: 'panel-sub' }, `Closest buildings with a room free${when}${dur}`),
    lockNote(),
  ];
  if (!list.length) {
    out.push(h('p', { class: 'empty' }, dur
      ? 'No rooms nearby are free that long at this time. Try a shorter time under Filters.'
      : 'No rooms nearby are free at this time.'));
    return out;
  }
  const reports = lockReports();
  out.push(h('ul', { class: 'near' }, list.map(({ code, m }) => {
    const rooms = found.get(code);
    // The room free the longest (rest of the day beats any end time); room-number order breaks ties.
    // Rooms reported locked only if every free room is.
    const left = (x) => (x.s.minsFree == null ? Infinity : x.s.minsFree);
    const best = sinkLocked(rooms.slice().sort((a, c) => left(c) - left(a) || a.r.room.localeCompare(c.r.room, 'en', { numeric: true })),
      (x) => reports.has(x.r.id))[0];
    const name = state.data.buildings[code]?.name || FALLBACK_BUILDING_NAMES[code] || '';
    const bestText = best.s.until == null ? `${best.r.id} rest of day` : `${best.r.id} until ${formatMinutes(best.s.until)}`;
    return h('li', null, h('button', { type: 'button', class: 'near-row', onclick: () => selectBuilding(code, { pan: true }) },
      h('span', { class: 'near-head' },
        h('span', { class: 'near-name' }, h('b', null, code), name && name !== code ? ` ${name}` : ''),
        h('span', { class: 'near-walk' }, walkLabel(m))),
      h('span', { class: 'near-detail' }, `${rooms.length} free · ${bestText}`)));
  })));
  return out;
}

// Fit the map around you and the listed buildings, in the part of the map not under the sheet.
function fitNearby() {
  if (!state.nearby || !map) return;
  const pts = [state.nearby];
  for (const code of nearbyShown) {
    const b = state.data.buildings[code];
    if (b.polygon?.length) pts.push(...b.polygon.map(([lng, lat]) => [lat, lng]));
    else pts.push([b.lat, b.lng]);
  }
  const animate = !reducedMotion();
  if (pts.length === 1) map.setView(centerFor(state.nearby, 17), 17, { animate });
  else map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [40, 40], paddingBottomRight: [40, 40 + sheetCover()], maxZoom: 18, animate });
  mapMoved = true;
}

function showNearby(here) {
  state.nearby = here;
  state.selected = null;
  state.highlightRoom = null;
  layers?.clearLibrary();
  render();
  fitNearby();
  $('panel').scrollTop = 0;
}

function backToNearby() {
  state.selected = null;
  render();
  fitNearby();
  $('panel').scrollTop = 0;
  $('panel').focus({ preventScroll: true });
}

/* ---------- selection ---------- */
function panTo(latlng, far) {
  const z = far ? 17 : Math.max(map.getZoom(), 17);
  if (far) map.setView(centerFor(latlng, z), z, { animate: false });
  else map.flyTo(centerFor(latlng, z), z, { animate: !reducedMotion(), duration: 0.6 });
}

function selectBuilding(code, opts = {}) {
  state.selected = code;
  state.highlightRoom = opts.room || null;
  layers?.clearLibrary();
  if (code) {
    if (opts.openSpots) layers?.wantSpotsOpen(code);
    // Study spots load the first time a building is opened (a same-site file, not the live feed).
    if (layers && !layers.spotsLoaded()) layers.ensureSpots().then((ok) => { if (ok && state.selected === code) render({ keepFocus: true }); });
  }
  if (!code && campusBounds && !map.getBounds().intersects(campusBounds)) fitCampus();
  render();
  if (code && opts.pan) {
    const l = bLayers.get(code);
    const ll = l ? l.label.getLatLng() : (layers?.spotCoords(code) ? L.latLng(layers.spotCoords(code)) : null);
    if (ll) panTo(ll, offCampus.has(code));
  }
  if (opts.openSpots) $('panel').scrollTop = 0;
}

/* ---------- search ---------- */
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function searchResults(q) {
  const nq = norm(q);
  if (!nq) return [];
  const out = [];
  for (const [code, b] of Object.entries(state.data.buildings || {})) {
    const c = norm(code), n = norm(b.name || '');
    const score = c === nq ? 0 : c.startsWith(nq) ? 1 : n.startsWith(nq) ? 2 : n.includes(nq) ? 3 : -1;
    if (score >= 0) out.push({ kind: 'building', code, text: `${code}  ${b.name || ''}`, score });
  }
  for (const r of state.rooms) {
    const id = norm(r.id);
    if (id === nq) out.push({ kind: 'room', room: r, text: r.id, score: 0 });
    else if (id.startsWith(nq)) out.push({ kind: 'room', room: r, text: r.id, score: 4 });
    else if (norm(r.room).startsWith(nq) || (nq.length >= 3 && id.includes(nq))) out.push({ kind: 'room', room: r, text: r.id, score: 5 });
  }
  out.sort((a, b) => a.score - b.score || a.text.localeCompare(b.text, 'en', { numeric: true }));
  return out.slice(0, 8);
}

function initSearch() {
  const q = $('q'), list = $('q-results');
  let items = [], active = -1;
  const close = () => { list.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1; q.removeAttribute('aria-activedescendant'); };
  const choose = (it) => {
    close();
    if (phone()) q.blur(); // put the keyboard away so the rooms sheet has room
    if (it.kind === 'building') { q.value = it.code; selectBuilding(it.code, { pan: true }); }
    else { q.value = it.room.id; selectBuilding(it.room.building, { pan: true, room: it.room.id }); }
  };
  const paint = () => {
    list.replaceChildren(...items.map((it, i) => {
      const li = h('li', { role: 'option', id: `qr-${i}`, 'aria-selected': String(i === active), class: i === active ? 'active' : '' },
        h('span', { class: 'r-kind' }, it.kind === 'building' ? 'Building' : 'Room'), ` ${it.text}`);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(it); });
      return li;
    }));
    if (!items.length) list.replaceChildren(h('li', { class: 'none', role: 'option', 'aria-disabled': 'true' }, 'No matching building or room'));
    list.hidden = false;
    q.setAttribute('aria-expanded', 'true');
    if (active >= 0) q.setAttribute('aria-activedescendant', `qr-${active}`); else q.removeAttribute('aria-activedescendant');
  };
  q.addEventListener('input', () => {
    if (!q.value.trim()) return close();
    items = searchResults(q.value); active = -1; paint();
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); active = (active + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter') { const it = items[active >= 0 ? active : 0]; if (it && !list.hidden) { e.preventDefault(); choose(it); } }
    else if (e.key === 'Escape') close();
  });
  q.addEventListener('blur', close);
}

/* ---------- time + filter controls ---------- */
function setFiltersOpen(open) {
  $('filters').hidden = !open;
  $('filters-btn').setAttribute('aria-expanded', String(open));
}

function initControls() {
  const timeIn = $('time-in'), dayIn = $('day-in');
  dayIn.addEventListener('change', () => {
    if (!dayIn.value) return;
    // Picking today while live stays live; otherwise keep the chosen time (the current one if it was live).
    if (state.live && dayIn.value === torontoParts(new Date()).dateStr) return;
    if (state.live) syncFromNow();
    state.live = false;
    state.dateStr = dayIn.value;
    render();
  });
  timeIn.addEventListener('change', () => {
    if (!timeIn.value) return;
    state.live = false;
    const [hh, mm] = timeIn.value.split(':').map(Number);
    state.minutes = hh * 60 + mm;
    render();
  });
  $('now-btn').addEventListener('click', () => { state.live = true; render(); });
  document.querySelectorAll('input[name="minfree"]').forEach((r) => r.addEventListener('change', () => {
    state.minFree = r.value === 'all' ? 'all' : Number(r.value);
    render();
  }));

  const fBtn = $('filters-btn'), fBox = $('filters');
  fBtn.addEventListener('click', () => setFiltersOpen(fBox.hidden));
  $('filters-done').addEventListener('click', () => { setFiltersOpen(false); fBtn.focus({ preventScroll: true }); });

  // Keep the search results above the on-screen keyboard: --vvh is the height you can actually see.
  const vv = window.visualViewport;
  if (vv) {
    const setVvh = () => document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    vv.addEventListener('resize', setVvh);
    setVvh();
  }
  document.addEventListener('click', (e) => {
    if (!fBox.hidden && !fBox.contains(e.target) && !fBtn.contains(e.target)) setFiltersOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.target.closest?.('dialog') || e.target === $('q')) return;
    if (!fBox.hidden) { setFiltersOpen(false); fBtn.focus(); } else if (!$('panel').hidden) closePanel();
  });
}

// The regular class period: the most common start and end dates in the data (a few special sections
// start earlier or finish later). Falls back to the stated term dates.
let _classRange;
function classRange() {
  if (_classRange !== undefined) return _classRange;
  const starts = new Map(), ends = new Map();
  for (const r of state.rooms) {
    for (const list of Object.values(r.busy || {})) {
      for (const iv of list) {
        if (iv[2]) starts.set(iv[2], (starts.get(iv[2]) || 0) + 1);
        if (iv[3]) ends.set(iv[3], (ends.get(iv[3]) || 0) + 1);
      }
    }
  }
  const mode = (m) => [...m].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0]?.[0];
  const d = state.data;
  const lo = mode(starts) || d.term_start, hi = mode(ends) || d.term_end;
  _classRange = lo && hi ? [lo, hi] : null;
  return _classRange;
}

let dayKey = '';
function renderDays() {
  const opts = dayOptions(new Date());
  const key = opts[0].value;
  if (key !== dayKey) {
    dayKey = key;
    $('day-in').replaceChildren(...opts.map((o) => h('option', { value: o.value }, o.label)));
  }
  // A picked day that has slipped into the past (midnight passed) becomes today.
  if (state.dateStr < key) state.dateStr = key;
  $('day-in').value = state.dateStr;
}

// Classes on the picked day across all rooms (weekly meetings whose date range covers it).
function classesOn(dateStr, weekday) {
  let n = 0;
  for (const r of state.rooms) n += activeIntervals(r, dateStr, weekday).length;
  return n;
}

function renderControls() {
  if (state.live) syncFromNow();
  renderDays();
  const timeIn = $('time-in');
  if (document.activeElement !== timeIn) timeIn.value = formatMinutes(state.minutes);
  $('now-btn').setAttribute('aria-pressed', String(state.live));

  const nFilters = (state.minFree !== 'all') + $('layer-libs').checked + $('layer-spots').checked;
  $('filters-btn').textContent = nFilters ? `Filters (${nFilters})` : 'Filters';

  const notes = [];
  const rng = classRange();
  if (rng && (state.dateStr < rng[0] || state.dateStr > rng[1])) {
    notes.push(`Outside the class period (${prettyDay(rng[0])} to ${prettyDay(rng[1])}), so most rooms show as free.`);
  } else {
    const n = classesOn(state.dateStr, torontoParts(currentDate()).weekday);
    const day = `${weekdayName(state.dateStr)}s`;
    if (n === 0) notes.push(`No classes scheduled on ${day}, so every room shows as free.`);
    else if (n < 20) notes.push(`Only ${n} class${n === 1 ? '' : 'es'} scheduled on ${day}, so most rooms show as free.`);
  }
  if (state.minutes < 7 * 60 || state.minutes >= 22 * 60) notes.push('Outside usual class hours; buildings may be locked.');
  const note = $('when-note');
  note.hidden = notes.length === 0;
  note.textContent = notes.join(' ');
}

/* ---------- render loop ---------- */
const focusables = (root) => [...root.querySelectorAll('button, a[href], summary, input, [tabindex="0"]')];

// keepFocus is for renders nobody asked for (clock tick, live data arriving): keep keyboard focus on
// the same control instead of letting it fall back to the page.
function render({ keepFocus = false } = {}) {
  const panel = $('panel');
  const idx = keepFocus && panel.contains(document.activeElement) ? focusables(panel).indexOf(document.activeElement) : -1;
  renderControls();
  updateMap();
  layers?.update();
  renderPanel();
  syncPanel();
  if (idx >= 0) focusables(panel)[idx]?.focus({ preventScroll: true });
}

/* ---------- boot ---------- */
async function boot() {
  initInfo(); // works even if the room data fails to load
  try {
    state.data = await loadData();
  } catch (e) {
    $('panel').hidden = false;
    $('panel').replaceChildren(h('h2', { class: 'panel-title' }, 'Could not load room data'),
      h('p', { class: 'empty' }, `${e.message}. Run scripts/build_site_data.py or scripts/make_demo_rooms.py, then reload.`));
    return;
  }
  state.rooms = state.data.rooms;
  try { state.photos = cleanManifest(await loadJson('data/room_photos.json')); } catch { /* photos are optional */ }
  try { state.sizes = cleanSizes(await loadJson('data/room_sizes.json')); } catch { /* estimates are optional */ }
  for (const r of state.rooms) {
    if (!state.roomsByBuilding.has(r.building)) state.roomsByBuilding.set(r.building, []);
    state.roomsByBuilding.get(r.building).push(r);
  }
  $('demo-banner').hidden = !state.data.demo;
  document.body.classList.toggle('is-demo', !!state.data.demo);
  syncFromNow();
  initControls();
  initSearch();
  initSheet();
  initMap();
  layers = initLayers({
    h, $, state, bLayers,
    getMap: () => map,
    currentDate,
    whenText,
    classRange,
    loadJson,
    render,
    selectBuilding,
    panTo,
    isOffCampus: (code) => offCampus.has(code),
  });
  render();
  // Markers' DOM elements exist after first add; paint labels again once Leaflet has laid them out.
  requestAnimationFrame(updateMap);

  // Shared locked reports: on load, every 2 minutes while the tab is visible, and on coming back to it.
  refreshLocks();
  setInterval(() => { if (!document.hidden) refreshLocks(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLocks(); });

  let lastKey = '';
  setInterval(() => {
    const p = torontoParts(new Date());
    // Live: repaint every minute. Picked: only when the day rolls over, so "Today" stays right.
    const key = state.live ? `${p.dateStr} ${p.minutes}` : p.dateStr;
    if (key !== lastKey) { lastKey = key; render({ keepFocus: true }); }
  }, 15000);
}

boot();
