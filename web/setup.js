const $ = (id) => document.getElementById(id);
const video = $('video');
const overlay = $('overlay');
const CHECK_EVERY = 8000;

let step = 'start'; // start | finding | review | lineup | live
let still = null; // the setup photo, kept only in this page
let desks = [];
let shot = null; // the last checked photo, shown with the model's answer for it
let seen = {};
let checking = false;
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

function takeStill() {
  if (!still) still = { ...photo(false), shape: video.videoWidth / video.videoHeight };
}

function drawCamera() {
  const ghost = step === 'lineup' && still;
  const picture = step === 'live' ? shot : still;
  const frozen = picture && !ghost;
  $('still').hidden = !picture;
  if (picture && $('still').src !== picture.image) $('still').src = picture.image;
  $('camera').classList.toggle('photo', !!frozen);
  $('camera').classList.toggle('ghost', !!ghost);
  $('frame').classList.toggle('short', $('camera').clientHeight < 320);
}

function answer(desk) {
  const spotted = seen[desk.number];
  return spotted ? (spotted.taken ? 'taken' : 'free') : '';
}

function drawDesks() {
  document.querySelectorAll('.tag').forEach((t) => t.remove());
  overlay.innerHTML = desks.map((d, i) => {
    const [x1, y1, x2, y2] = d.box.map((v) => v * 1000);
    const look = step === 'live' ? answer(d) : `${d.sure ? '' : 'check'} ${d === selected ? 'selected' : ''}`;
    return `<g class="box ${look}" data-i="${i}" ${step === 'review' ? 'tabindex="0" role="button"' : ''} aria-label="Desk ${d.number}${d.sure ? '' : ', please check'}"><rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}"/></g>`;
  }).join('') + (adding ?? []).map(([x, y]) => `<circle cx="${x * 1000}" cy="${y * 1000}" r="8" fill="#7db4ff"/>`).join('');
  for (const d of desks) {
    const tag = document.createElement('span');
    tag.className = 'tag';
    const spotted = step === 'live' && seen[d.number];
    tag.textContent = spotted ? `${d.number}: ${spotted.taken ? spotted.sees || 'taken' : 'free'}` : d.number;
    if (spotted) tag.classList.add(answer(d));
    tag.style.left = `${(d.box[0] + d.box[2]) * 50}%`;
    tag.style.top = `${(d.box[1] + d.box[3]) * 50}%`;
    $('camera').append(tag);
  }
  $('camera').classList.toggle('adding', !!adding);
}

const message = () => (error ? `<p class="error" id="error" role="alert">${error}</p>` : '');

const unsure = () => desks.some((d) => !d.sure);

// The main buttons float over the picture so they are reachable on a phone without scrolling.
const islands = {
  start: () => (still ? '<button class="secondary" data-do="retake">Retake</button><button data-do="find">Try again</button>' : '<button data-do="find">Find desks</button>'),
  finding: () => '<p>Finding desks</p>',
  review: () => {
    if (adding) return `<p>${adding.length ? 'Tap the opposite corner' : 'Tap one corner'}</p><button class="secondary" data-do="cancel">Cancel</button>`;
    return `<button class="secondary" data-do="retake">Retake</button><button data-do="confirm" ${unsure() || !desks.length ? 'disabled' : ''}>Confirm desks</button>`;
  },
  lineup: () => '<button class="secondary" data-do="edit">Back</button><button data-do="start">Start checking</button>',
  live: () => (checking ? '<p>Checking a new photo</p>' : ''),
};

const panels = {
  start: () => `<h2>Take a photo of the room</h2><p>Hold the phone so the picture is upright and every desk is in view, then tap Find desks. An empty room works best. You can put the camera down afterwards.</p>${message()}
    <button class="secondary" data-do="add">Add desks by hand</button>`,
  finding: () => '<h2>Looking for desks</h2><p class="muted">This can take up to 30 seconds. You can put the camera down.</p>',
  review: () => {
    if (adding) return '<h2>Add a desk</h2><p>Tap one corner of the desk in the picture, then the opposite corner. Include the chair.</p>';
    if (selected) return `<form id="edit" class="panel" style="padding: 0">
      <h2>Desk ${selected.number}</h2>${selected.sure ? '' : '<p>The model is not sure this is a desk.</p>'}
      <label>Desk number<input id="number" inputmode="numeric" value="${selected.number}" autocomplete="off" ${error ? 'aria-invalid="true" aria-describedby="error"' : ''}></label>${message()}
      <div class="actions"><button type="submit">${selected.sure ? 'Save' : 'Keep desk'}</button><button type="button" class="secondary" data-do="remove">Remove desk</button></div></form>`;
    return `<h2>${desks.length} ${desks.length === 1 ? 'desk' : 'desks'}</h2>
      <p>${unsure() ? 'Check the desks marked in orange, and add any that were missed.' : 'Select a desk to change its number or remove it.'}</p>${message()}
      <button class="secondary" data-do="add">Add a missed desk</button>`;
  },
  lineup: () => `<h2>Fix the camera in place</h2><p>Prop it up so each box sits on its desk${still ? ' and the live picture matches the faint photo' : ''}. From here on it must not move.</p>${message()}`,
  live: () => `<h2>Camera is running</h2><p>Keep this page open and in front. It takes a photo every ${CHECK_EVERY / 1000} seconds and shows what the model found.</p>
    <p class="muted small">Students see a desk turn green after two empty photos in a row.</p>
    <p class="muted small">${lastCheck || 'Waiting for the first check'}</p>${message()}
    <a class="button" href="/" target="_blank">Open the student page</a><button class="secondary" data-do="edit">Stop and edit desks</button>`,
};

const headings = {
  start: ['Set up Room 1', 'The camera finds and numbers the desks. You confirm them.'],
  finding: ['Set up Room 1', 'Finding desks'],
  review: ['Check the desks', 'Select any desk to renumber or remove it.'],
  lineup: ['Line up the camera', 'Match the live picture to your photo.'],
  live: ['Room 1 is live', 'Students can see which desks are free.'],
};

function render() {
  [$('title').textContent, $('subtitle').textContent] = headings[step];
  $('panel').innerHTML = panels[step]();
  $('island').innerHTML = islands[step]();
  drawCamera();
  drawDesks();
}

const actions = {
  async find() {
    error = '';
    try {
      takeStill();
      step = 'finding';
      render();
      const found = await api('POST', '/api/find', { image: still.image });
      desks = found.desks;
      step = 'review';
      if (!found.upright) error = 'This photo looks sideways, so the boxes may be wrong. Turn the phone until the picture is upright, then retake it.';
      else if (!desks.length) error = 'No desks found. Retake the photo, or add them by hand.';
    } catch (e) {
      step = 'start';
      error = e.message;
    }
  },
  retake() { still = null; desks = []; selected = null; error = ''; step = 'start'; },
  add() {
    error = '';
    try { takeStill(); } catch (e) { error = e.message; return; }
    step = 'review';
    selected = null;
    adding = [];
  },
  cancel() { adding = null; },
  remove() { desks = desks.filter((d) => d !== selected); selected = null; error = ''; },
  confirm() { step = 'lineup'; selected = null; error = ''; },
  async start() {
    if (!video.videoWidth) { error = 'The camera is not ready. Allow camera access, then try again.'; return; }
    const shape = video.videoWidth / video.videoHeight;
    if (still && Math.abs(shape / still.shape - 1) > 0.05) { error = 'Turn the camera the same way round as in your photo.'; return; }
    try {
      await api('PUT', '/api/desks', desks);
      step = 'live';
      seen = {};
      shot = null;
      lastCheck = '';
      error = '';
      keepAwake();
      checkNow();
    } catch (e) { error = e.message; }
  },
  edit() { step = 'review'; error = ''; },
};

for (const id of ['panel', 'island']) {
  $(id).addEventListener('click', async (e) => {
    const name = e.target.closest('[data-do]')?.dataset.do;
    if (name) { await actions[name](); render(); }
  });
}

// Without this a phone dims and locks, which stops the checks.
async function keepAwake() {
  if (step === 'live' && document.visibilityState === 'visible') await navigator.wakeLock?.request('screen').catch(() => {});
}
document.addEventListener('visibilitychange', keepAwake);
video.addEventListener('resize', drawCamera);
window.addEventListener('resize', drawCamera);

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
  if (selected) $('panel').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

overlay.addEventListener('keydown', (e) => {
  const box = e.target.closest('.box');
  if (!box || adding || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  select(box);
  render();
  $('number').focus();
});

let timer;
async function checkNow() {
  clearTimeout(timer);
  if (step !== 'live' || checking) return;
  const started = Date.now();
  checking = true;
  try {
    const clean = photo(false);
    const marked = photo(true);
    render();
    const result = await api('POST', '/api/check', marked);
    shot = clean;
    seen = result;
    lastCheck = `Last photo at ${new Date(started).toLocaleTimeString()}`;
    error = '';
  } catch (e) { error = e.message; }
  checking = false;
  if (step !== 'live') return;
  render();
  timer = setTimeout(checkNow, Math.max(0, CHECK_EVERY - (Date.now() - started)));
}

async function start() {
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
  } catch { error = 'The camera is blocked or missing. Allow camera access in the browser, then reload this page.'; }
  try { desks = await api('GET', '/api/desks'); } catch (e) { error = e.message; }
  // Saved desks go to review first: the camera may have moved, and checks cost money.
  if (desks.length) step = 'review';
  render();
}
start();
