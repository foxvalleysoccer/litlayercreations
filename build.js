/**
 * build.js — Lit Layer Creations static site generator
 *
 * Run: node build.js
 *
 * Generates:
 *   1. index.html          — fully static, all products baked in (no JS fetch needed)
 *   2. products/*.html     — one page per product with full SEO + gallery
 *   3. sitemap.xml         — updated with all product URLs
 */

const fs   = require('fs');
const path = require('path');
const { getDisplayName } = require('./product-naming');

// ─── Config ───────────────────────────────────────────────────────────────────
const BASE_URL        = 'https://litlayercreations.com';
const FB_PROFILE      = 'https://www.facebook.com/marketplace/profile/208200551/';
const BIG_BITE_URL    = 'https://www.bigbitecrankbaits.com/';
const YOUTUBE_URL     = 'https://www.youtube.com/@wisconsinfishing772';
const TROLLING_URL    = `${BASE_URL}/trolling-tracker/`;
const PAYPAL_EMAIL    = 'foxvalleysoccer@gmail.com';
const CASHAPP_TAG     = '$itsmejoshj';
const CASHAPP_URL     = 'https://cash.app/$itsmejoshj';
const WHATSAPP_URL    = '';   // ← add WhatsApp Business short link when ready (wa.me/message/XXXXX)
const PHONE           = '';
const DEFAULT_PRICE   = '30';
const SHIPPING_COST   = '10';
const PRODUCTS_DIR = path.join(__dirname, 'products');
// ──────────────────────────────────────────────────────────────────────────────

const EXCLUDED_PRODUCT_NAMES = new Set([
  'Bucks Mascot',
  'Bucks Maskot',
  'Bucks rectangle',
  'Bucks Retro',
  'Bucks Special',
  'Bucks Square'
]);

const LEGACY_PRODUCT_PATHS = {
  'customrequests-kimberly-papermakers': 'customrequests-kimberlypapermakers',
  'customrequests-neenah-volleyball': 'customrequests-neenahvolleyball',
  'pop-culture-chucky': 'halloween-chucky',
  'sports-dallas-cowboys-star': 'sports-cowboystar',
  'sports-brice-turang-world-series': 'sports-briceturangworldseries',
  'sports-the-miz-world-series': 'sports-themiz',
  'sports-william-contreras-world-series': 'sports-williamcontrerasworldseries'
};

const catalog = JSON.parse(fs.readFileSync('catalog.json', 'utf8'))
  .map(category => ({
    ...category,
    items: (category.items || []).filter(item => !EXCLUDED_PRODUCT_NAMES.has(item.name))
  }))
  .filter(category => category.items.length > 0);

if (!fs.existsSync(PRODUCTS_DIR)) fs.mkdirSync(PRODUCTS_DIR);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function analyticsHtml(product) {
  const productJson = JSON.stringify(product || null).replace(/</g, '\\u003c');
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=G-Z2NFK2Z8Q3"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', 'G-Z2NFK2Z8Q3');
  const analyticsProduct = ${productJson};
  if (analyticsProduct) {
    gtag('event', 'view_item', {currency: 'USD', value: analyticsProduct.price, items: [analyticsProduct]});
  }
  document.addEventListener('submit', function(event) {
    const form = event.target;
    if (!form.matches('form.paypal-form')) return;
    const itemNameField = form.elements.namedItem('item_name');
    const amountField = form.elements.namedItem('amount');
    if (!itemNameField || !amountField) return;
    const itemName = itemNameField.value;
    const price = Number(amountField.value);
    gtag('event', 'buy_click', {
      payment_provider: 'paypal', currency: 'USD', value: price,
      items: [analyticsProduct || {item_name: itemName, price: price}],
      transport_type: 'beacon'
    });
  });
</script>`;
}

function toSlug(str) {
  return str.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

function getSlug(category, name) {
  return `${toSlug(category)}-${toSlug(name)}`;
}

function getProductPath(category, name) {
  return `products/${getSlug(category, name)}.html`;
}

function resolveActualRelativePath(relPath) {
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
  let absPath = __dirname;
  const resolved = [];

  for (const part of parts) {
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
      return null;
    }

    const match = fs.readdirSync(absPath).find(entry => entry.toLowerCase() === part.toLowerCase());
    if (!match) {
      return null;
    }

    resolved.push(match);
    absPath = path.join(absPath, match);
  }

  return resolved.join('/');
}

function scoreMedia(src) {
  const lower = src.toLowerCase();
  const isVideo = lower.endsWith('.mp4');
  if (isVideo) return -1000;

  let score = 0;
  if (lower.endsWith('.png')) score += 100;
  if (lower.endsWith('.webp')) score += 80;
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) score += 40;

  if (/(front|angle|lit|light|on)/.test(lower)) score += 220;
  if (/(img[_-]?0?2|photo[_ -]?0?2|\(2\))/.test(lower)) score += 160;
  if (/(img[_-]?0?3|photo[_ -]?0?3|\(3\))/.test(lower)) score += 120;

  if (/(back|rear|cord|plug|remote|controller|inside|unlit|off)/.test(lower)) score -= 700;
  if (/(render|mockup|preview|generated|thumb|screenshot)/.test(lower)) score -= 450;
  if (/3mf-preview/.test(lower)) score -= 250;
  if (/(img[_-]?0?1|photo[_ -]?0?1|\(1\))/.test(lower)) score -= 220;
  if (/(top|bed|layout|sheet|artwork|source|flat|label)/.test(lower)) score -= 350;

  return score;
}

function isProductPhoto(src) {
  const name = path.posix.basename(src);
  return /\.(jpe?g|webp|png)$/i.test(name)
    && !/(?:preview|render|mockup|chatgpt|screenshot|generated|thumbnail|artwork)/i.test(name)
    && !/^OSU Helmet Angled Light\.png$/i.test(name);
}

const publicMediaCache = new Map();
function getResolvedMedia(item) {
  if (!publicMediaCache.has(item)) {
    const gallery = (item.media || []).filter(src => isProductPhoto(src) || /\.mp4$/i.test(src));
    const resolved = gallery.map(resolveActualRelativePath);
    const media = item.holdFromStore || resolved.some(src => !src) || !gallery.some(isProductPhoto)
      ? []
      : [...new Set(resolved)].sort((a, b) => scoreMedia(b) - scoreMedia(a));
    const cover = item.coverImage && resolveActualRelativePath(item.coverImage);
    if (cover && media.includes(cover) && isProductPhoto(cover)) {
      media.splice(media.indexOf(cover), 1);
      media.unshift(cover);
    }
    publicMediaCache.set(item, media);
  }
  return publicMediaCache.get(item);
}

function publicDescription(item, displayName, category) {
  return item.description || (item.showcaseOnly
    ? 'A finished custom light box from Lit Layer Creations in Neenah, Wisconsin.'
    : generateDescription(displayName, category, item.sizeInches));
}

function paypalBuyNowButton(itemName, btnClass, price = DEFAULT_PRICE) {
 const data = JSON.stringify({name:itemName,price:Number(price)}).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
 return `<button type="button" class="${btnClass || 'btn btn-paypal'}" data-cart-item="${data}">Add to Cart</button>`;
}

function featureListHtml(sizeInches = 9) {
  return `<ul class="feature-list">
        <li class="fl-size">📏 About ${sizeInches}" at the largest dimension</li>
        <li class="fl-usb">🔌 USB powered</li>
        <li class="fl-remote">📡 Full remote control</li>
        <li class="fl-fade">🌈 Smooth fade effects</li>
      </ul>`;
}

function generateDescription(name, category, sizeInches = 9) {
  const cat = category.toLowerCase().replace(/\s+/g, '');
  const suffix = `About ${sizeInches} inches at the largest dimension. USB powered with full remote control — color-changing LEDs and smooth fade effects. Made to order in Neenah, Wisconsin. Ships nationwide.`;
  const map = {
    automotive:     `Custom 3D-printed ${name}. ${suffix}`,
    sports:         `Custom 3D-printed ${name}. Show your team pride with this handcrafted display. ${suffix}`,
    popculture:     `Custom 3D-printed ${name}. A unique display piece for fans and collectors. ${suffix}`,
    bands:          `Custom 3D-printed ${name}. A handcrafted display for music fans. ${suffix}`,
    christmas:      `Custom 3D-printed ${name}. A festive handcrafted holiday display. ${suffix}`,
    halloween:      `Custom 3D-printed ${name}. A spooky handcrafted display for Halloween fans. ${suffix}`,
    customrequests: `Custom 3D-printed ${name}. A one-of-a-kind handcrafted display made to order. ${suffix}`,
  };
  return map[cat] || `Custom 3D-printed ${name}. ${suffix}`;
}

// Shared CSS used by both index.html and product pages
const sharedStyles = `
  * { box-sizing: border-box; }
  body {
    font-family: system-ui, sans-serif;
    background: #0b1220;
    color: #fff;
    margin: 0;
    padding: 20px;
  }
  header { text-align: center; margin-bottom: 40px; }
  h1 { margin-bottom: 10px; color: #00d4ff; }
  a { color: #00d4ff; }
  .btn {
    background: #00d4ff;
    color: #000;
    border: none;
    padding: 8px 14px;
    border-radius: 5px;
    cursor: pointer;
    text-decoration: none;
    display: inline-block;
    font-size: 14px;
    font-weight: bold;
  }
  .btn:hover { background: #0099cc; color: #fff; }
  .btn-cashapp   { background: #00D632; color: #000; }
  .btn-cashapp:hover { background: #00b029; color: #000; }
  .btn-whatsapp  { background: #25D366; color: #000; }
  .btn-whatsapp:hover { background: #1ebe5d; color: #000; }
  .btn-paypal    { background: #0070ba; color: #fff; border: none; font-family: inherit; }
  .btn-paypal:hover { background: #003087; color: #fff; }
  .paypal-form   { display: inline-block; margin: 0; }
  .payment-strip {
    display: flex; flex-wrap: wrap; justify-content: center;
    align-items: center; gap: 10px; margin: 12px 0 4px;
    font-size: 13px; color: #aaa;
  }
  .payment-strip a, .payment-strip span.ps-paypal {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 5px 12px; border-radius: 20px;
    font-weight: bold; font-size: 13px; text-decoration: none;
  }
  .payment-strip .ps-cashapp   { background: #00D632; color: #000; }
  .payment-strip .ps-whatsapp  { background: #25D366; color: #000; }
  .payment-strip .ps-paypal    { background: #003087; color: #fff; }
  .site-actions { display: flex; justify-content: center; gap: 10px; margin-top: 14px; }
  .ecosystem {
    max-width: 1100px; margin: 0 auto 32px; padding: 18px;
    border: 1px solid #18384a; background: #0a2230; border-radius: 8px;
  }
  .ecosystem h2 { margin: 0 0 8px; color: #ffd35c; }
  .ecosystem p { margin: 0 0 14px; color: #cfe7ef; }
  .ecosystem-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  .ecosystem-card {
    display: block; min-height: 116px; padding: 12px; border-radius: 8px;
    border: 1px solid #1f5268; background: #071925; color: #fff; text-decoration: none;
  }
  .ecosystem-card strong { display: block; color: #00d4ff; margin-bottom: 6px; }
  .ecosystem-card span { color: #bdd6de; font-size: 13px; line-height: 1.35; }
  .ecosystem-card:hover { border-color: #ffd35c; }
  .feature-list { list-style: disc; margin: 12px 0; padding-left: 22px; }
  .feature-list li { margin: 6px 0; font-size: 14px; color: #ddd; font-weight: 600; }
  .fl-size::marker   { color: #8ecfff; }
  .fl-usb::marker    { color: #ffd54a; }
  .fl-remote::marker { color: #c792ff; }
  .fl-sound::marker  { color: #ff7ab8; }
  .fl-fade::marker   { color: #47cf73; }
  .fl-fade {
    background: linear-gradient(90deg, #ff5f6d, #ffc371, #47cf73, #2196f3, #9b59b6);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
`;

const catalogStyles = `
  .category { margin-top: 40px; }
  .category h2 {
    border-bottom: 2px solid #00d4ff;
    padding-bottom: 10px;
    cursor: pointer;
    user-select: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .category h2::after { content: '▼'; font-size: 14px; transition: transform 0.3s; }
  .category.collapsed h2::after { transform: rotate(-90deg); }
  .category .items { transition: max-height 0.3s ease-out, opacity 0.3s ease-out; overflow: hidden; }
  .category.collapsed .items { max-height: 0 !important; opacity: 0; margin: 0; }
  .items { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; }
  .card {
    background: #141c2f;
    border-radius: 10px;
    padding: 15px;
    box-shadow: 0 4px 8px rgba(0,0,0,0.3);
    transition: transform 0.2s;
    display: flex;
    flex-direction: column;
  }
  .card:hover { transform: translateY(-5px); }
  .card h3 { margin: 0 0 8px; color: #00d4ff; }
  .card p { margin: 4px 0; font-size: 14px; flex-grow: 1; }
  .card-price { color: #ffcc00; font-weight: 800; margin: 8px 0 4px; }
  .card-footer { margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap; }
  .media {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin: 10px 0;
    max-height: 258px;
    overflow: hidden;
  }
  .media.has-more { flex-wrap: nowrap; overflow-x: auto; max-height: none; padding-bottom: 8px; }
  .media.has-more::-webkit-scrollbar { height: 6px; }
  .media.has-more::-webkit-scrollbar-track { background: #0b1220; border-radius: 3px; }
  .media.has-more::-webkit-scrollbar-thumb { background: #00d4ff; border-radius: 3px; }
  .media img, .media video { width: 80px; height: 80px; object-fit: cover; border-radius: 6px; cursor: pointer; flex-shrink: 0; }
  @media (max-width: 900px) { .ecosystem-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 560px) { .ecosystem-grid { grid-template-columns: 1fr; } }
`;

const productPageStyles = `
  body { max-width: 1200px; margin: 0 auto; padding: 20px; }
  .back-link { display: inline-block; margin-bottom: 20px; color: #00d4ff; text-decoration: none; }
  .back-link:hover { text-decoration: underline; }
  .breadcrumb { font-size: 13px; margin-bottom: 20px; color: #aaa; }
  .breadcrumb a { color: #00d4ff; text-decoration: none; }
  .breadcrumb span { margin: 0 6px; }
  .product-details { display: flex; gap: 40px; margin-bottom: 40px; flex-wrap: wrap; }
  .media-gallery { flex: 1; min-width: 280px; }
  .main-media-wrap { margin-bottom: 12px; }
  .main-image, .main-video {
    width: 100%;
    max-width: 500px;
    height: auto;
    border-radius: 10px;
    display: block;
  }
  .no-image {
    width: 100%;
    max-width: 500px;
    height: 300px;
    background: #141c2f;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #00d4ff;
    font-size: 18px;
  }
  .thumbnails { display: flex; gap: 8px; flex-wrap: wrap; }
  .thumbnail {
    width: 80px;
    height: 80px;
    object-fit: cover;
    border-radius: 6px;
    cursor: pointer;
    border: 2px solid transparent;
    flex-shrink: 0;
  }
  .thumbnail.active { border-color: #00d4ff; }
  .details { flex: 1; min-width: 280px; }
  .details h2 { color: #00d4ff; margin-top: 0; }
  .details p { line-height: 1.6; }
  .price { font-size: 28px; font-weight: bold; color: #ffcc00; margin: 16px 0; }
  .options { margin: 20px 0; }
  .options label { display: block; margin: 12px 0 4px; color: #aaa; font-size: 14px; }
  .options select {
    padding: 8px 12px;
    background: #141c2f;
    color: #fff;
    border: 1px solid #00d4ff;
    border-radius: 5px;
    width: 200px;
  }
  .cta-buttons { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 24px; }
  .cta-buttons .btn { padding: 12px 20px; font-size: 15px; }
  .shipping-note { font-size: 13px; color: #aaa; margin-top: 16px; }
  .ar-preview {
    margin: 24px 0;
    padding: 16px;
    background: #141c2f;
    border: 1px solid rgba(0, 212, 255, 0.35);
    border-radius: 10px;
  }
  .ar-preview h3 { color: #00d4ff; margin: 0 0 6px; }
  .ar-preview p { color: #c8d4e6; font-size: 14px; margin: 0 0 12px; }
  model-viewer {
    width: 100%;
    max-width: 500px;
    height: 360px;
    background: #0b1220;
    border-radius: 10px;
  }
  @media (max-width: 600px) {
    .product-details { flex-direction: column; }
    model-viewer { height: 300px; }
  }
`;

const cartPageStyles = `
  body { max-width: 1200px; margin: 0 auto; padding: 20px; }
  .cart-page { max-width: 1050px; margin: 0 auto 48px; }
  .cart-page > h1 { margin-bottom: 24px; }
  .cart-layout { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 24px; align-items: start; }
  .cart-items { display: grid; gap: 12px; }
  .cart-row, .cart-summary, .cart-empty {
    background: #141c2f;
    border: 1px solid #263650;
    border-radius: 8px;
    padding: 18px;
  }
  .cart-row { display: flex; justify-content: space-between; align-items: center; gap: 20px; }
  .cart-row h2 { color: #00d4ff; font-size: 18px; margin: 0 0 6px; }
  .cart-row p { color: #c8d4e6; margin: 0; }
  .cart-controls { display: flex; align-items: end; gap: 10px; }
  .cart-controls label { color: #c8d4e6; font-size: 13px; }
  .cart-controls input {
    display: block;
    width: 72px;
    margin-top: 4px;
    padding: 8px;
    color: #fff;
    background: #0b1220;
    border: 1px solid #00d4ff;
    border-radius: 5px;
  }
  .btn-secondary { background: #334155; color: #fff; }
  .btn-secondary:hover { background: #475569; }
  .cart-summary { position: sticky; top: 20px; }
  .cart-summary h2 { color: #00d4ff; margin-top: 0; }
  .cart-summary > div { display: flex; justify-content: space-between; gap: 16px; margin: 10px 0; }
  .cart-summary .cart-total { border-top: 1px solid #40516c; padding-top: 12px; font-size: 19px; }
  .cart-summary p { color: #c8d4e6; font-size: 13px; line-height: 1.45; }
  .cart-checkout, .cart-checkout .btn { width: 100%; }
  .cart-empty { text-align: center; padding: 44px 20px; }
  .cart-empty h2 { color: #00d4ff; }
  @media (max-width: 760px) {
    .cart-layout { grid-template-columns: 1fr; }
    .cart-summary { position: static; }
    .cart-row { align-items: flex-start; flex-direction: column; }
  }
`;

// ─── Generate individual product page ─────────────────────────────────────────

function generateProductPage(item, category) {
  const slug       = getSlug(category, item.name);
  const pageUrl    = `${BASE_URL}/products/${slug}.html`;
  const displayName = getDisplayName(item, category);
  const description = publicDescription(item, displayName, category);
  const productPrice = item.price || DEFAULT_PRICE;
  const showcase = item.showcaseOnly === true;
  const catSlug    = toSlug(category);
  const arModel = item.arModel || '';

  const allMedia   = getResolvedMedia(item);
  const firstImage = allMedia.find(m => !m.endsWith('.mp4'));
  const arPoster = item.arPoster || firstImage || '';
  const ogImage    = firstImage ? `${BASE_URL}/${firstImage}` : `${BASE_URL}/Images/Logo.png`;

  // Build thumbnail HTML
  const thumbsHtml = allMedia.map((src, i) => {
    const isVideo  = src.endsWith('.mp4');
    const fromRoot = `../${src}`;
    const active   = i === 0 ? ' active' : '';
    if (isVideo) {
      return `<video class="thumbnail${active}" src="${fromRoot}" onclick="changeMedia(this, true)" title="${displayName} video – Lit Layer Creations"></video>`;
    }
    return `<img class="thumbnail${active}" src="${fromRoot}" onclick="changeMedia(this, false)" alt="${displayName} photo ${i + 1} – Lit Layer Creations" loading="lazy">`;
  }).join('\n      ');

  // Main media element
  let mainMediaHtml;
  if (firstImage) {
    mainMediaHtml = `<img id="main-media" class="main-image" src="../${firstImage}" alt="${displayName} – custom 3D printed – Lit Layer Creations">`;
  } else if (allMedia.length > 0) {
    mainMediaHtml = `<video id="main-media" class="main-video" controls><source src="../${allMedia[0]}" type="video/mp4"></video>`;
  } else {
    mainMediaHtml = `<div class="no-image">No photo yet — coming soon</div>`;
  }

  const arHtml = arModel ? `
    <div class="ar-preview" id="ar-preview">
      <h3>View In Your Room</h3>
      <p>Try this light as a phone-friendly 3D preview. On supported Android phones, tap the AR button to place it in your space.</p>
      <model-viewer
        src="../${arModel}"
        ${arPoster ? `poster="../${arPoster}"` : ''}
        alt="${displayName} 3D preview"
        camera-controls
        touch-action="pan-y"
          ar
          ar-modes="webxr scene-viewer quick-look"
          ar-placement="floor"
          ar-scale="fixed"
          shadow-intensity="0.6"
          exposure="1">
        <button slot="ar-button" class="btn">View In Your Room</button>
      </model-viewer>
    </div>` : '';
  const arScript = arModel ? '\n<script type="module" src="https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js"></script>' : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
${analyticsHtml(showcase ? undefined : {item_id: slug, item_name: displayName, item_category: category, price: Number(productPrice)})}
<script src="../cart.js?v=2" defer></script>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${displayName} | Custom 3D Printed | Lit Layer Creations</title>
<meta name="description" content="${description}" />
<link rel="canonical" href="${pageUrl}" />

<!-- Open Graph -->
<meta property="og:type" content="${showcase ? 'website' : 'product'}" />
<meta property="og:url" content="${pageUrl}" />
<meta property="og:title" content="${displayName} – Lit Layer Creations" />
<meta property="og:description" content="${description}" />
<meta property="og:image" content="${ogImage}" />
<meta property="og:site_name" content="Lit Layer Creations" />

<!-- Twitter Card -->
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${displayName} – Lit Layer Creations" />
<meta name="twitter:description" content="${description}" />
<meta name="twitter:image" content="${ogImage}" />
${arScript}

${showcase ? '' : `<!-- Structured Data: Product -->
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "${displayName}",
  "description": "${description.replace(/"/g, '\\"')}",
  "image": "${ogImage}",
  "brand": { "@type": "Brand", "name": "Lit Layer Creations" },
  "offers": {
    "@type": "Offer",
    "price": "${productPrice}.00",
    "priceCurrency": "USD",
    "availability": "https://schema.org/InStock",
    "url": "${pageUrl}",
    "seller": {
      "@type": "LocalBusiness",
      "name": "Lit Layer Creations",
      "address": {
        "@type": "PostalAddress",
        "addressLocality": "Neenah",
        "addressRegion": "WI",
        "addressCountry": "US"
      }
    }
  }
}
</script>

`}
<!-- Breadcrumb -->
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "Home", "item": "${BASE_URL}/" },
    { "@type": "ListItem", "position": 2, "name": "${category}", "item": "${BASE_URL}/#${catSlug}" },
    { "@type": "ListItem", "position": 3, "name": "${displayName}", "item": "${pageUrl}" }
  ]
}
</script>

<style>
${sharedStyles}
${productPageStyles}
</style>
</head>
<body>

<nav class="breadcrumb">
  <a href="../index.html">Home</a>
  <span>›</span>
  <a href="../index.html#${catSlug}">${category}</a>
  <span>›</span>
  ${displayName}
</nav>

<header>
  <a href="../index.html"><img src="../Images/Logo.png" alt="Lit Layer Creations Logo" style="max-width:160px;height:auto;margin-bottom:8px;"></a>
  <h1>Lit Layer Creations</h1>
  <div class="payment-strip">
    <span>💳 We accept:</span>
    <span class="ps-paypal">🅿️ PayPal</span>
    <a href="${CASHAPP_URL}" target="_blank" class="ps-cashapp">💵 Cash App ${CASHAPP_TAG}</a>
  </div>
  <div class="site-actions">
    <a href="../cart.html" class="btn" data-cart-link>Cart<span data-cart-count></span></a>
  </div>
</header>

<div class="product-details">
  <div class="media-gallery">
    <div class="main-media-wrap">
      ${mainMediaHtml}
    </div>
    <div class="thumbnails">
      ${thumbsHtml}
    </div>
  </div>

  <div class="details">
    <h2>${displayName}</h2>
    <p>${description}</p>
    ${arHtml}
    ${featureListHtml(item.sizeInches)}
    ${showcase ? '<p class="shipping-note">Custom project showcase. Not for sale.</p>' : `<div class="price">$${productPrice}.00 <span style="font-size:14px;color:#aaa;">Shipping: $10 per order; free with 4+ lights</span></div>

    <div class="cta-buttons">
      ${paypalBuyNowButton(displayName, undefined, productPrice)}
      <a href="${CASHAPP_URL}" target="_blank" class="btn btn-cashapp">💵 Pay with Cash App</a>
    </div>

    <p class="shipping-note">
      Local pickup available in Neenah, WI · Ships nationwide
    </p>`}
  </div>
</div>

<script>
function changeMedia(thumb, isVideo) {
  const wrap = document.querySelector('.main-media-wrap');
  if (isVideo) {
    wrap.innerHTML = '<video id="main-media" class="main-video" controls autoplay><source src="' + thumb.src + '" type="video/mp4"></video>';
  } else {
    wrap.innerHTML = '<img id="main-media" class="main-image" src="' + thumb.src + '" alt="${displayName} – Lit Layer Creations">';
  }
  document.querySelectorAll('.thumbnail').forEach(t => t.classList.remove('active'));
  thumb.classList.add('active');
}
</script>

</body>
</html>`;
}

// ─── Generate static index.html ───────────────────────────────────────────────

function generateIndex() {
  let catalogHtml = '';

  catalog.forEach(cat => {
    if (['Old Labels'].includes(cat.category)) return; // internal — skip entirely
    const catSlug = toSlug(cat.category);
    let itemsHtml = '';

    cat.items.filter(item => getResolvedMedia(item).some(isProductPhoto)).forEach(item => {
      const productPath = getProductPath(cat.category, item.name);
      const displayName = getDisplayName(item, cat.category);
      const description = publicDescription(item, displayName, cat.category);
      const productPrice = item.price || DEFAULT_PRICE;
      const allMedia = getResolvedMedia(item);
      const cover = allMedia.find(isProductPhoto);
      const mediaClass='media';
      const mediaHtml=cover ? `<img data-src="${cover}" alt="${displayName}" width="160" height="160" loading="lazy" decoding="async">` : '';

      itemsHtml += `
      <div class="card">
        <h3>${displayName}</h3>
        <p>${description}</p>
        ${item.showcaseOnly ? '<div class="card-price">Showcase only</div>' : `<div class="card-price">$${productPrice}.00</div>`}
        <div class="${mediaClass}">${mediaHtml}
        </div>
        <div class="card-footer">
          <a href="${productPath}" class="btn">View Details</a>
          ${item.arModel ? `<a href="${productPath}#ar-preview" class="btn">View In Room</a>` : ''}
          ${item.showcaseOnly ? '' : paypalBuyNowButton(displayName, 'btn btn-paypal', productPrice)}
        </div>
      </div>`;
    });

    if (!itemsHtml) return;
    catalogHtml += `
  <section class="category collapsed" id="${catSlug}">
    <h2><button type="button" class="category-toggle" aria-expanded="false">${cat.category}</button></h2>
    <div class="items" hidden>${itemsHtml}
    </div>
  </section>`;
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  ${analyticsHtml()}
  <script src="cart.js?v=2" defer></script>

  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Custom LED Light Boxes | Automotive, Sports &amp; Pop Culture | Lit Layer Creations – Neenah, WI</title>
  <meta name="description" content="Custom 3D-printed LED light boxes for cars, sports teams, and pop culture. Ghostbusters, Corvette, Batman, and 150+ more designs. Made to order in Neenah, Wisconsin. Starting at $${DEFAULT_PRICE}." />
  <meta name="keywords" content="custom LED light box, 3D printed light box, custom neon sign, Ghostbusters LED light, Corvette light box, custom car light, Neenah Wisconsin, Lit Layer Creations" />
  <link rel="canonical" href="${BASE_URL}/" />

  <!-- Open Graph -->
  <meta property="og:type" content="website" />
  <meta property="og:url" content="${BASE_URL}/" />
  <meta property="og:title" content="Lit Layer Creations – Custom 3D Printed LED Light Boxes" />
  <meta property="og:description" content="Custom LED light boxes for cars, sports teams, and pop culture. 150+ designs. Made to order in Neenah, WI. Starting at $${DEFAULT_PRICE}." />
  <meta property="og:image" content="${BASE_URL}/Images/Logo.png" />
  <meta property="og:site_name" content="Lit Layer Creations" />

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="Lit Layer Creations – Custom 3D Printed LED Light Boxes" />
  <meta name="twitter:description" content="Custom LED light boxes for cars, sports teams, and pop culture. 150+ designs. Made to order in Neenah, WI." />
  <meta name="twitter:image" content="${BASE_URL}/Images/Logo.png" />

  <!-- Structured Data: Local Business -->
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "name": "Lit Layer Creations",
    "description": "Custom 3D-printed LED light boxes for automotive, sports, and pop culture themes. Made to order in Neenah, Wisconsin. Ships nationwide.",
    "url": "${BASE_URL}",
    "image": "${BASE_URL}/Images/Logo.png",
    "address": {
      "@type": "PostalAddress",
      "addressLocality": "Neenah",
      "addressRegion": "WI",
      "addressCountry": "US"
    },
    "priceRange": "$${DEFAULT_PRICE}–$65",
    "currenciesAccepted": "USD",
    "paymentAccepted": "PayPal, Cash App",
    "areaServed": "US",
    "sameAs": ["${FB_PROFILE}", "${BIG_BITE_URL}", "${YOUTUBE_URL}"]
  }
  </script>

  <style>
${sharedStyles}
${catalogStyles}
.category-toggle{font:inherit;color:inherit;background:none;border:0;cursor:pointer;width:100%;text-align:left;padding:8px;}
.category .items[hidden]{display:none;}
.media img{width:160px;height:160px;}
  </style>
</head>
<body>

<header>
  <img src="Images/Logo.png" alt="Lit Layer Creations Logo" style="max-width:200px;height:auto;margin-bottom:10px;">
  <h1>Lit Layer Creations</h1>
  <p>Custom 3D Printed LED Light Boxes · Neenah, WI · Ships Nationwide</p>
  <div class="payment-strip">
    <span>💳 We accept:</span>
    <span class="ps-paypal">🅿️ PayPal</span>
    <a href="${CASHAPP_URL}" target="_blank" class="ps-cashapp">💵 Cash App ${CASHAPP_TAG}</a>
  </div>
  <div class="site-actions">
    <a href="cart.html" class="btn" data-cart-link>Cart<span data-cart-count></span></a>
  </div>
</header>

<div id="catalog">
${catalogHtml}
</div>

<section class="ecosystem" aria-label="Connected Wisconsin fishing and maker projects">
  <h2>Also From This Wisconsin Maker</h2>
  <p>Lit Layer Creations connects with our fishing projects, mobile tools, videos, and handmade crankbait work.</p>
  <div class="ecosystem-grid">
    <a class="ecosystem-card" href="${BIG_BITE_URL}" target="_blank">
      <strong>Big Bite Crankbaits</strong>
      <span>Hand-crafted crankbaits, bait builds, and fishing products.</span>
    </a>
    <a class="ecosystem-card" href="${YOUTUBE_URL}" target="_blank">
      <strong>Wisconsin Fishing YouTube</strong>
      <span>Underwater footage, bait tests, and local Wisconsin fishing videos.</span>
    </a>
    <a class="ecosystem-card" href="${TROLLING_URL}" target="_blank">
      <strong>Trolling Speed App</strong>
      <span>GPS speed, trip tracking, lake maps, and waypoint tools.</span>
    </a>
    <a class="ecosystem-card" href="products/sports-packy-packer.html#ar-preview">
      <strong>AR Preview Pilot</strong>
      <span>Try the Packy Packer light in a phone-friendly 3D room preview.</span>
    </a>
  </div>
</section>

<script>
const categories=Array.from(document.querySelectorAll('.category'));
const chicagoDate=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'numeric'}).formatToParts(new Date());
const year=Number(chicagoDate.find(p=>p.type==='year').value);
const month=Number(chicagoDate.find(p=>p.type==='month').value);
const seasonalDefault=year>=2027?'sports':month>=11?'christmas':'halloween';
function openCategory(id){
 const selected=categories.find(c=>c.id===id)||categories.find(c=>c.id===seasonalDefault)||categories[0];
 categories.forEach(c=>{const open=c===selected;c.classList.toggle('collapsed',!open);c.querySelector('.items').hidden=!open;c.querySelector('button').setAttribute('aria-expanded',String(open));if(open)c.querySelectorAll('img[data-src]').forEach((img,i)=>{img.loading=i<4?'eager':'lazy';img.fetchPriority=i<4?'high':'auto';img.src=img.dataset.src;img.removeAttribute('data-src');});});
}
categories.forEach(c=>c.querySelector('button').addEventListener('click',()=>{openCategory(c.id);history.replaceState(null,'','#'+c.id);}));
window.addEventListener('hashchange',()=>openCategory(location.hash.slice(1)));
openCategory(location.hash.slice(1)||seasonalDefault);
</script>

</body>
</html>`;
}

function generateCartPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  ${analyticsHtml()}
  <script src="cart.js?v=2" defer></script>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Shopping Cart | Lit Layer Creations</title>
  <meta name="description" content="Review your Lit Layer Creations light box order and continue to secure PayPal checkout." />
  <link rel="canonical" href="${BASE_URL}/cart.html" />
  <style>
${sharedStyles}
${cartPageStyles}
  </style>
</head>
<body>
  <header>
    <a href="index.html"><img src="Images/Logo.png" alt="Lit Layer Creations Logo" style="max-width:160px;height:auto;margin-bottom:8px;"></a>
    <h1>Lit Layer Creations</h1>
    <div class="site-actions">
      <a href="index.html" class="btn">Continue Shopping</a>
      <a href="cart.html" class="btn" data-cart-link>Cart<span data-cart-count></span></a>
    </div>
  </header>
  <main class="cart-page">
    <h1>Your Cart</h1>
    <div data-cart-page></div>
  </main>
</body>
</html>`;
}

// ─── Generate sitemap.xml ─────────────────────────────────────────────────────

function generateSitemap(productSlugs) {
  const today = new Date().toISOString().split('T')[0];
  let urls = `  <url>
    <loc>${BASE_URL}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>\n`;

  productSlugs.forEach(({ category, name }) => {
    const slug = getSlug(category, name);
    urls += `  <url>
    <loc>${BASE_URL}/products/${slug}.html</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>\n`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}</urlset>`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

console.log('Building Lit Layer Creations...\n');

const productSlugs = [];
const generatedProductFiles = new Set();
let pageCount = 0;
let skippedCount = 0;

// Generate product pages
catalog.forEach(cat => {
  // Skip utility/internal categories from getting public pages
  const skip = ['Old Labels'].includes(cat.category);

  cat.items.filter(item => getResolvedMedia(item).some(isProductPhoto)).forEach(item => {
    productSlugs.push({ category: cat.category, name: item.name });

    if (!skip) {
      const html     = generateProductPage(item, cat.category);
      const slug     = getSlug(cat.category, item.name);
      const filePath = path.join(PRODUCTS_DIR, `${slug}.html`);
      fs.writeFileSync(filePath, html.replace(/[ \t]+$/gm, ''), 'utf8');
      generatedProductFiles.add(`${slug}.html`);
      pageCount++;
    } else {
      skippedCount++;
    }
  });
});

console.log(`✅ Generated ${pageCount} product pages (${skippedCount} internal items skipped)`);

for (const [oldSlug, newSlug] of Object.entries(LEGACY_PRODUCT_PATHS)) {
  if (!generatedProductFiles.has(`${newSlug}.html`)) continue;
  const file = `${oldSlug}.html`;
  if (generatedProductFiles.has(file)) continue;
  const target = `${newSlug}.html`;
  fs.writeFileSync(path.join(PRODUCTS_DIR, file), `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0;url=${target}">
<link rel="canonical" href="${BASE_URL}/products/${target}">
<title>Page moved</title></head>
<body><a href="${target}">Open the product page</a></body></html>`, 'utf8');
  generatedProductFiles.add(file);
}

fs.readdirSync(PRODUCTS_DIR)
  .filter(file => file.endsWith('.html') && !generatedProductFiles.has(file))
  .forEach(file => fs.unlinkSync(path.join(PRODUCTS_DIR, file)));

// Generate index.html
const indexHtml = generateIndex().replace(/[ \t]+$/gm, '');
fs.writeFileSync(path.join(__dirname, 'index.html'), indexHtml, 'utf8');
console.log('✅ Generated index.html (fully static, no JS fetch)');

const cartHtml = generateCartPage();
fs.writeFileSync(path.join(__dirname, 'cart.html'), cartHtml, 'utf8');
console.log('✅ Generated cart.html');

// Generate sitemap.xml
const sitemapXml = generateSitemap(productSlugs.filter(p =>
  !['Old Labels'].includes(p.category)
));
fs.writeFileSync(path.join(__dirname, 'sitemap.xml'), sitemapXml, 'utf8');
console.log('✅ Generated sitemap.xml');

console.log(`\n🚀 Done! ${pageCount + 2} pages total (${pageCount} products + index + cart)`);
console.log('   Run: git add -A && git commit && git push\n');
