const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const CHECK_EVERY = 5000;

let step = 'start'; // start | finding | review | live
let desks = [];
let status = {};
let selected = null;
let adding = null; // null, or the corners clicked so far
let error = '';
let lastCheck = '';

async function api(method, path, body) {
  const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Something went wrong. Try again.');
  return data;
}

// Numbered boxes are drawn on the photo so the model can answer with desk numbers alone.
function photo(withBoxes) {
  if (!video.videoWidth) throw new Error('The camera is not ready. Allow camera access, then try again.');
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(1280, video.videoWidth);
  canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  if (withBoxes) {
    ctx.font = 'bold 24px sans-serif';
    ctx.lineWidth = 3;
    for (const { number, box: [x1, y1, x2, y2] } of desks) {
      const x = x1 * canvas.width, y = y1 * canvas.height;
      ctx.strokeStyle = '#ffff00';
      ctx.strokeRect(x, y, (x2 - x1) * canvas.width, (y2 - y1) * canvas.height);
      ctx.fillStyle = '#ffff00';
      ctx.fillRect(x, y, ctx.measureText(number).width + 12, 30);
      ctx.fillStyle = '#000';
      ctx.fillText(number, x + 6, y + 24);
    }
  }
  return { image: canvas.toDataURL('image/jpeg', 0.8) };
}

function drawDesks() {
  document.querySelectorAll('.tag').forEach((t) => t.remove());
  overlay.innerHTML = desks.map((d, i) => {
    const [x1, y1, x2, y2] = d.box.map((v) => v * 1000);
    const look = step === 'live' ? status[d.number] ?? '' : `${d.sure ? '' : 'check'} ${d === selected ? 'selected' : ''}`;
    return `<g class="box ${look}" data-i="${i}" ${step === 'review' ? 'tabindex="0" role="button"' : ''} aria-label="Desk ${d.number}${d.sure ? '' : ', please check'}"><rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}"/></g>`;
  }).join('') + (adding ?? []).map(([x, y]) => `<circle cx="${x * 1000}" cy="${y * 1000}" r="8" fill="#7db4ff"/>`).join('');
  for (const d of desks) {
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = d.number;
    tag.style.left = `${(d.box[0] + d.box[2]) * 50}%`;
    tag.style.top = `${(d.box[1] + d.box[3]) * 50}%`;
    $('camera').append(tag);
  }
  $('camera').classList.toggle('adding', !!adding);
}

const message = () => (error ? `<p class="error" id="error" role="alert">${error}</p>` : '');

const panels = {
  start: () => `<h2>Before you start</h2><p>Point the camera so every desk is in view. An empty room works best.</p>${message()}
    <button data-do="find">Find desks</button><button class="secondary" data-do="add">Add desks by hand</button>`,
  finding: () => '<h2>Looking for desks</h2><p class="muted">This can take a little while.</p><button disabled>Finding desks</button>',
  review: () => {
    if (adding) return `<h2>Add a desk</h2><p>Click ${adding.length ? 'the opposite corner' : 'one corner of the desk, then the opposite corner'}. Include the chair.</p><button class="secondary" data-do="cancel">Cancel</button>`;
    if (selected) return `<form id="edit" class="panel" style="padding: 0">
      <h2>Desk ${selected.number}</h2>${selected.sure ? '' : '<p>The model is not sure this is a desk.</p>'}
      <label>Desk number<input id="number" inputmode="numeric" value="${selected.number}" autocomplete="off" ${error ? 'aria-invalid="true" aria-describedby="error"' : ''}></label>${message()}
      <div class="actions"><button type="submit">${selected.sure ? 'Save' : 'Keep desk'}</button><button type="button" class="secondary" data-do="remove">Remove desk</button></div></form>`;
    const checks = desks.filter((d) => !d.sure).length;
    return `<h2>${desks.length} ${desks.length === 1 ? 'desk' : 'desks'}</h2>
      <p>${checks ? 'Check the desks marked in orange, and add any that were missed.' : 'Select a desk to change its number or remove it.'}</p>${message()}
      <button class="secondary" data-do="add">Add a missed desk</button><button class="secondary" data-do="find">Find desks again</button>
      <button data-do="confirm" ${checks || !desks.length ? 'disabled' : ''}>Confirm desks</button>`;
  },
  live: () => `<h2>Camera is running</h2><p>Keep this page open and in front. It checks the desks about every ${CHECK_EVERY / 1000} seconds.</p>
    <p class="muted small">${lastCheck || 'Waiting for the first check'}</p>${message()}
    <a class="button" href="/" target="_blank">Open the student page</a><button class="secondary" data-do="edit">Stop and edit desks</button>`,
};

const headings = {
  start: ['Set up Room 1', 'The camera finds and numbers the desks. You confirm them.'],
  finding: ['Set up Room 1', 'Finding desks'],
  review: ['Check the desks', 'Select any desk to renumber or remove it.'],
  live: ['Room 1 is live', 'Students can see which desks are free.'],
};

function render() {
  [$('title').textContent, $('subtitle').textContent] = headings[step];
  $('panel').innerHTML = panels[step]();
  drawDesks();
}

const actions = {
  async find() {
    const before = step;
    error = '';
    try {
      const image = photo(false);
      step = 'finding';
      render();
      desks = await api('POST', '/api/find', image);
      step = 'review';
      if (!desks.length) error = 'No desks found. Move the camera and try again, or add them by hand.';
    } catch (e) {
      step = before;
      error = e.message;
    }
  },
  add() { step = 'review'; adding = []; error = ''; },
  cancel() { adding = null; },
  remove() { desks = desks.filter((d) => d !== selected); selected = null; error = ''; },
  async confirm() {
    try {
      await api('PUT', '/api/desks', desks);
      step = 'live';
      status = {};
      lastCheck = '';
      error = '';
    } catch (e) { error = e.message; }
  },
  edit() { step = 'review'; error = ''; },
};

$('panel').addEventListener('click', async (e) => {
  const name = e.target.closest('[data-do]')?.dataset.do;
  if (name) { await actions[name](); render(); }
});

$('panel').addEventListener('submit', (e) => {
  e.preventDefault();
  const number = Number($('number').value);
  if (!Number.isInteger(number) || number < 1) error = 'Enter a whole number, like 12.';
  else if (desks.some((d) => d !== selected && d.number === number)) error = `Desk ${number} already exists. Choose another number.`;
  else { Object.assign(selected, { number, sure: true }); selected = null; error = ''; }
  render();
  if (error) $('number').focus();
});

function addCorner(point) {
  adding.push(point);
  if (adding.length < 2) return;
  const [[ax, ay], [bx, by]] = adding;
  adding = null;
  const box = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  if (box[2] - box[0] < 0.02 || box[3] - box[1] < 0.02) { error = 'That box was too small. Try again.'; return; }
  desks.push({ number: Math.max(0, ...desks.map((d) => d.number)) + 1, box, sure: true });
}

function select(box) {
  selected = box ? desks[box.dataset.i] : null;
  error = '';
}

overlay.addEventListener('click', (e) => {
  if (step !== 'review') return;
  if (adding) {
    const area = overlay.getBoundingClientRect();
    addCorner([(e.clientX - area.left) / area.width, (e.clientY - area.top) / area.height]);
  } else select(e.target.closest('.box'));
  render();
});

overlay.addEventListener('keydown', (e) => {
  const box = e.target.closest('.box');
  if (!box || adding || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  select(box);
  render();
  $('number').focus();
});

async function checkLoop() {
  if (step === 'live') {
    try {
      const result = await api('POST', '/api/check', photo(true));
      if (step === 'live') {
        status = result;
        lastCheck = `Last checked at ${new Date().toLocaleTimeString()}`;
        error = '';
      }
    } catch (e) { error = e.message; }
    if (step === 'live') render();
  }
  setTimeout(checkLoop, CHECK_EVERY);
}

async function start() {
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
  } catch { error = 'The camera is blocked or missing. Allow camera access in the browser, then reload this page.'; }
  try { desks = await api('GET', '/api/desks'); } catch (e) { error = e.message; }
  // Saved desks go to review first: the camera may have moved, and checks cost money.
  if (desks.length) step = 'review';
  render();
  checkLoop();
}
start();
