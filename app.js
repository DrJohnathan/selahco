/* ── Selah Co. storefront ─────────────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const money = n => '$' + Number(n).toFixed(2);

let PRODUCTS = [];
let CART = JSON.parse(localStorage.getItem('selah_cart') || '[]'); // {id,size,qty}
let activeCat = 'all';

document.getElementById('yr').textContent = new Date().getFullYear();

/* Toast */
const toastEl = $('#toast');
window.toast = (msg) => {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(window._t);
  window._t = setTimeout(() => toastEl.classList.remove('show'), 2200);
};

/* ── Load products ── */
async function loadProducts() {
  try {
    PRODUCTS = await (await fetch('/api/products')).json();
  } catch { PRODUCTS = []; }
  renderGrid();
}

function renderGrid() {
  const grid = $('#grid');
  const items = PRODUCTS.filter(p => activeCat === 'all' || p.category === activeCat);
  if (!items.length) { grid.innerHTML = '<div class="empty">No products in this category yet.</div>'; return; }
  grid.innerHTML = items.map(p => {
    const sizes = (p.sizes || []).map((s, i) =>
      `<button class="${i === 0 ? 'sel' : ''}" data-size="${s}">${s}</button>`).join('');
    return `<article class="card" data-id="${p.id}">
      <div class="ph">
        <span class="tag">${p.category}</span>
        <img src="${p.image}" alt="${esc(p.name)}" loading="lazy"/>
      </div>
      <div class="body">
        <h3>${esc(p.name)}</h3>
        <div class="price">${money(p.price)}</div>
        <p class="desc">${esc(p.description || '')}</p>
        <div class="sizes">${sizes}</div>
        <button class="btn add">Add to cart</button>
      </div>
    </article>`;
  }).join('');

  grid.querySelectorAll('.card').forEach(card => {
    card.querySelectorAll('.sizes button').forEach(b =>
      b.onclick = () => {
        card.querySelectorAll('.sizes button').forEach(x => x.classList.remove('sel'));
        b.classList.add('sel');
      });
    card.querySelector('.add').onclick = () => {
      const id = card.dataset.id;
      const size = card.querySelector('.sizes button.sel')?.dataset.size || '';
      addToCart(id, size);
    };
  });
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ── Cart ── */
function saveCart() { localStorage.setItem('selah_cart', JSON.stringify(CART)); }
function cartQty() { return CART.reduce((n, i) => n + i.qty, 0); }

function addToCart(id, size) {
  const line = CART.find(i => i.id === id && i.size === size);
  if (line) line.qty++; else CART.push({ id, size, qty: 1 });
  saveCart(); renderCart();
  const p = PRODUCTS.find(x => x.id === id);
  toast(`Added · ${p ? p.name : 'item'}`);
  openCart();
}

function changeQty(idx, d) {
  CART[idx].qty += d;
  if (CART[idx].qty <= 0) CART.splice(idx, 1);
  saveCart(); renderCart();
}
function removeLine(idx) { CART.splice(idx, 1); saveCart(); renderCart(); }

function cartTotal() {
  return CART.reduce((sum, i) => {
    const p = PRODUCTS.find(x => x.id === i.id);
    return sum + (p ? p.price * i.qty : 0);
  }, 0);
}

function renderCart() {
  $('#cartCount').textContent = cartQty();
  const body = $('#cartBody');
  if (!CART.length) {
    body.innerHTML = '<div class="cart-empty">Your cart is empty.</div>';
  } else {
    body.innerHTML = CART.map((i, idx) => {
      const p = PRODUCTS.find(x => x.id === i.id) || {};
      return `<div class="line">
        <img src="${p.image || '/assets/placeholder.svg'}" alt=""/>
        <div class="info">
          <div class="nm">${esc(p.name || 'Item')}</div>
          <div class="muted" style="font-size:13px">${i.size ? 'Size ' + i.size + ' · ' : ''}${money(p.price || 0)}</div>
          <div class="qty">
            <button data-dec="${idx}">−</button><span>${i.qty}</span><button data-inc="${idx}">+</button>
            <button class="rm" data-rm="${idx}" style="margin-left:auto">Remove</button>
          </div>
        </div>
      </div>`;
    }).join('');
    body.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => changeQty(+b.dataset.inc, 1));
    body.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => changeQty(+b.dataset.dec, -1));
    body.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => removeLine(+b.dataset.rm));
  }
  $('#subtotal').textContent = money(cartTotal());
  renderPayPal();
}

/* ── Drawer open/close ── */
const overlay = $('#overlay'), drawer = $('#drawer');
function openCart() { overlay.classList.add('open'); drawer.classList.add('open'); }
function closeCart() { overlay.classList.remove('open'); drawer.classList.remove('open'); }
$('#openCart').onclick = openCart;
$('#closeCart').onclick = closeCart;
overlay.onclick = closeCart;

/* ── Filters ── */
$('#filters').querySelectorAll('.chip').forEach(c => c.onclick = () => {
  $('#filters .chip.active')?.classList.remove('active');
  c.classList.add('active');
  activeCat = c.dataset.cat;
  renderGrid();
});
document.querySelectorAll('.nav-links a[data-cat]').forEach(a => a.onclick = () => {
  activeCat = a.dataset.cat;
  $('#filters .chip.active')?.classList.remove('active');
  $(`#filters .chip[data-cat="${activeCat}"]`)?.classList.add('active');
  renderGrid();
});

/* ── PayPal ── */
let ppLoaded = false, ppRendered = false;
async function loadPayPalSDK() {
  if (ppLoaded) return true;
  let cfg;
  try { cfg = await (await fetch('/api/paypal/config')).json(); } catch { cfg = {}; }
  if (!cfg.clientId || cfg.clientId.startsWith('your-')) {
    $('#ppNote').textContent = 'Add your PayPal Client ID in .env to enable live checkout.';
    return false;
  }
  await new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(cfg.clientId)}&currency=${cfg.currency || 'USD'}`;
    s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
  ppLoaded = true;
  return true;
}

async function renderPayPal() {
  const container = $('#paypal-button-container');
  if (!CART.length) { container.innerHTML = ''; ppRendered = false; return; }
  if (ppRendered) return;
  const ok = await loadPayPalSDK();
  if (!ok || !window.paypal) return;
  container.innerHTML = '';
  ppRendered = true;
  window.paypal.Buttons({
    style: { shape: 'pill', color: 'black', layout: 'vertical', label: 'checkout' },
    createOrder: async () => {
      const r = await fetch('/api/paypal/create-order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: CART }),
      });
      const d = await r.json();
      if (!r.ok) { toast(d.error || 'Could not start checkout'); throw new Error(d.error); }
      return d.id;
    },
    onApprove: async (data) => {
      const r = await fetch('/api/paypal/capture-order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderID: data.orderID }),
      });
      const d = await r.json();
      if (r.ok && d.status === 'COMPLETED') {
        CART = []; saveCart(); renderCart();
        toast('Order complete — thank you! ✦');
        closeCart();
      } else {
        toast('Payment could not be completed');
      }
    },
    onError: () => toast('Something went wrong with PayPal'),
  }).render('#paypal-button-container');
}

/* init */
loadProducts().then(renderCart);
