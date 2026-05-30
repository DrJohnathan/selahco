/* ── Selah Co. admin ──────────────────────────────────── */
const $ = (s) => document.querySelector(s);
const money = n => '$' + Number(n).toFixed(2);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const toastEl = $('#toast');
const toast = (m) => { toastEl.textContent = m; toastEl.classList.add('show'); setTimeout(() => toastEl.classList.remove('show'), 2200); };

/* ── Session check ── */
async function checkAuth() {
  try {
    const r = await fetch('/api/me');
    if (r.ok) { const d = await r.json(); showDash(d.email); return; }
  } catch {}
  showLogin();
}
function showLogin() { $('#loginView').style.display = ''; $('#dashView').style.display = 'none'; }
function showDash(email) {
  $('#loginView').style.display = 'none';
  $('#dashView').style.display = '';
  $('#who').textContent = email;
  loadProducts();
}

/* ── Login ── */
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  const r = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: $('#email').value, password: $('#password').value }),
  });
  const d = await r.json();
  if (r.ok) showDash(d.email);
  else $('#loginErr').textContent = d.error || 'Login failed';
};

$('#logout').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); showLogin(); };

/* ── Image picker ── */
const drop = $('#drop'), fileInput = $('#pimg'), preview = $('#preview');
drop.onclick = () => fileInput.click();
fileInput.onchange = () => {
  const f = fileInput.files[0];
  if (!f) return;
  drop.classList.add('has');
  drop.innerHTML = `Selected: ${esc(f.name)}<br/><span style="font-size:12px">click to change</span>`;
  preview.src = URL.createObjectURL(f);
  preview.style.display = 'block';
};

/* ── Create product ── */
$('#prodForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#prodErr').textContent = '';
  const btn = $('#saveBtn'); btn.disabled = true; btn.textContent = 'Publishing…';
  const fd = new FormData();
  fd.append('name', $('#pname').value);
  fd.append('category', $('#pcat').value);
  fd.append('price', $('#pprice').value);
  fd.append('sizes', $('#psizes').value);
  fd.append('description', $('#pdesc').value);
  if (fileInput.files[0]) fd.append('image', fileInput.files[0]);

  const r = await fetch('/api/products', { method: 'POST', body: fd });
  const d = await r.json();
  btn.disabled = false; btn.textContent = 'Publish product';
  if (r.ok) {
    toast('Product published ✦');
    e.target.reset();
    drop.classList.remove('has');
    drop.innerHTML = 'Click to upload an image<br/><span style="font-size:12px">JPG, PNG or WEBP · up to 8MB</span>';
    preview.style.display = 'none';
    loadProducts();
  } else {
    $('#prodErr').textContent = d.error || 'Could not save';
  }
};

/* ── List + delete ── */
async function loadProducts() {
  const list = await (await fetch('/api/products')).json();
  $('#count').textContent = `${list.length} product${list.length === 1 ? '' : 's'} live`;
  $('#plist').innerHTML = list.map(p => `
    <div class="prow">
      <img src="${p.image}" alt="${esc(p.name)}"/>
      <div class="pi">
        <div class="cat">${esc(p.category)}</div>
        <h4>${esc(p.name)}</h4>
        <div class="p">${money(p.price)}</div>
      </div>
      <button class="del" data-id="${p.id}">Delete</button>
    </div>`).join('') || '<p class="muted">No products yet — add your first above.</p>';
  $('#plist').querySelectorAll('.del').forEach(b => b.onclick = async () => {
    if (!confirm('Delete this product?')) return;
    await fetch('/api/products/' + b.dataset.id, { method: 'DELETE' });
    toast('Deleted');
    loadProducts();
  });
}

checkAuth();
