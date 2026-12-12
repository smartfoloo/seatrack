const app = document.getElementById('app');
const ping = document.getElementById('ping');
let rooms = [];
let offline = false;
let shown = '';
const notify = new Set();

const statuses = (room) => room.rows.flat();
const countOf = (room, status) => statuses(room).filter((s) => s === status).length;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const isFull = (room) => countOf(room, 'taken') > 0 && countOf(room, 'taken') === statuses(room).length;
// There is no history yet, so this is example text and the page says so.
const forecast = (room) => (isFull(room) ? 'Usually opens around 3:40 PM' : 'Usually fills by 4:30 PM');

function deskMap(room) {
  const cols = Math.max(...room.rows.map((r) => r.length));
  const aisle = cols >= 4 && cols % 2 === 0;
  const benches = [];
  for (let i = 0; i < room.rows.length; i += 2) {
    const cells = room.rows.slice(i, i + 2).flatMap((row) => Array.from({ length: cols }, (_, c) =>
      `${aisle && c === cols / 2 ? '<span></span>' : ''}<span class="desk ${row[c] ?? 'gap'}"></span>`));
    benches.push(`<div class="bench${aisle ? ' aisle' : ''}">${cells.join('')}</div>`);
  }
  return `<div class="map" style="--cols:${cols};--half:${cols / 2}" role="img" aria-label="Desk map, ${countOf(room, 'free')} of ${statuses(room).length} desks free">${benches.join('')}</div>`;
}

function count(room) {
  const free = countOf(room, 'free');
  if (!statuses(room).length) return '<span class="count none">Not set up</span>';
  if (free) return `<span class="count">${free} free</span>`;
  return isFull(room) ? '<span class="count full">Full</span>' : '<span class="count none">No data</span>';
}

function roomList() {
  const free = rooms.reduce((sum, r) => sum + countOf(r, 'free'), 0);
  const known = rooms.reduce((sum, r) => sum + countOf(r, 'free') + countOf(r, 'taken'), 0);
  return `
    <header class="stack"><h1>${plural(free, 'desk')} free</h1><p class="muted">Out of ${known} in ${rooms.length} rooms</p></header>
    ${[...new Set(rooms.map((r) => r.floor))].map((floor) => `
      <section class="floor"><h2>Floor ${floor}</h2><div class="rooms">
        ${rooms.filter((r) => r.floor === floor).map((r) => `<a class="room card" href="#${r.id}"><strong>${r.name}</strong>${count(r)}</a>`).join('')}
      </div></section>`).join('')}`;
}

function subtitle(room) {
  const total = statuses(room).length;
  const free = countOf(room, 'free');
  let text = `${free} of ${total} desks free`;
  if (!total) text = 'not set up yet';
  else if (isFull(room)) text = `all ${total} desks taken`;
  else if (countOf(room, 'unknown') === total) text = 'the camera is off';
  return `Floor ${room.floor}, ${text}${room.sample ? ', sample data' : ''}`;
}

function roomPage(room) {
  const free = countOf(room, 'free');
  const known = free + countOf(room, 'taken');
  const on = notify.has(room.id);
  const here = rooms.indexOf(room);
  const nearby = rooms.filter((r) => r !== room && countOf(r, 'free'))
    .sort((a, b) => Math.abs(rooms.indexOf(a) - here) - Math.abs(rooms.indexOf(b) - here)).slice(0, 3);
  return `
    <a class="back" href="#"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>All rooms</a>
    <header class="stack"><h1>${room.name}</h1><p class="muted">${subtitle(room)}</p></header>
    <div class="room-layout">
      ${statuses(room).length ? deskMap(room) : '<div></div>'}
      <div class="side">
        <section class="notify">
          ${known ? `<div class="stack"><h2>${forecast(room)}</h2><p class="muted small">Example forecast, not real history yet</p></div>` : ''}
          <button id="notify" class="${on ? 'secondary' : ''}">${on ? 'Stop notifying me' : `Notify me when ${free ? 'another' : 'a'} desk opens`}</button>
          ${on ? '<p class="muted small">Keep this page open to get notified.</p>' : ''}
        </section>
        ${free || !nearby.length ? '' : `<section class="floor"><h2>Nearest rooms with space</h2><div class="card list">
          ${nearby.map((r) => `<a href="#${r.id}"><span>${r.name}</span>${count(r)}</a>`).join('')}</div></section>`}
      </div>
    </div>`;
}

function render() {
  const room = rooms.find((r) => `#${r.id}` === location.hash);
  const html = (offline ? '<p class="error" role="status">Connection lost. These numbers may be out of date.</p>' : '')
    + (rooms.length ? (room ? roomPage(room) : roomList()) : '<p class="muted">Loading rooms</p>');
  if (html === shown) return;
  shown = html;
  const focused = document.activeElement?.id || document.activeElement?.getAttribute('href');
  app.innerHTML = html;
  if (focused) [...app.querySelectorAll('a, button')].find((e) => (e.id || e.getAttribute('href')) === focused)?.focus();
  document.title = room ? `${room.name} · SeatTrack` : 'SeatTrack';
  document.getElementById('notify')?.addEventListener('click', () => {
    if (!notify.delete(room.id)) notify.add(room.id);
    render();
  });
}

function openedIn(before, after) {
  const old = before ? statuses(before) : [];
  return statuses(after).filter((s, i) => s === 'free' && old[i] === 'taken').length;
}

function showPing(room, opened) {
  ping.innerHTML = `<div class="ping"><a href="#${room.id}"><strong>${plural(opened, 'desk')} just opened in ${room.name}</strong></a>
    <button aria-label="Dismiss"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;
  const close = () => { ping.innerHTML = ''; };
  ping.querySelector('button').addEventListener('click', close);
  ping.querySelector('a').addEventListener('click', close);
  navigator.vibrate?.(200);
}

async function update() {
  try {
    const response = await fetch('/api/state');
    if (!response.ok) throw new Error(response.status);
    const next = await response.json();
    for (const room of next) {
      const opened = openedIn(rooms.find((r) => r.id === room.id), room);
      if (opened && notify.has(room.id)) showPing(room, opened);
    }
    rooms = next;
    offline = false;
  } catch {
    offline = true;
  }
  render();
  setTimeout(update, 2000);
}

window.addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
update();
