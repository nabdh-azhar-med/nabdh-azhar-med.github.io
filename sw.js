/*
  نبض — service worker
  ---------------------------------------------------------------
  يخزّن هيكل الموقع (الصفحة، الأنماط، الأيقونات، ملف التسجيل) وملف
  التطبيق الكبير، ويقدّمهم بدون إنترنت.

  ⚠️ مهم للنشر: كل مرة تتغيّر فيها index.html أو assets/app.js أو
  assets/app.css أو الأيقونات، غيّر VERSION (مثلاً nabd-v4). التغيير
  بيخلّي النسخة الجديدة تعيد تنزيل كل الملفات المخزّنة من جديد، فأي
  مستخدم عنده النسخة القديمة هيشوف التحديث فورًا.
  لو نسيت تغيّرها، الملفات بتتحدّث في الخلفية والمستخدم بياخد شريط
  «فيه تحديث جديد» — يعني مفيش نسخة قديمة عالقة، بس التحديث بيحتاج
  ضغطة منه.
*/

const VERSION = 'nabd-v7';
const CACHE = 'nabd-' + VERSION;

const BASE = new URL('./', self.location.href);
const abs = (path) => new URL(path, BASE).href;

const INDEX = abs('index.html');
const BUNDLE = abs('assets/app.js');

// هيكل التطبيق: ملفات صغيرة، تتخزّن أول مرة (حوالي ١٤٠ كيلوبايت)
const SHELL = [
  '',
  'index.html',
  'assets/app.css',
  'assets/pwa.js',
  'assets/hero.js',
  'assets/images-1.js',
  'assets/images-2.js',
  'assets/images-3.js',
  'assets/images-4.js',
  'site.webmanifest',
  'favicon.svg',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png'
].map(abs);

// وقت انتظار الصفحة قبل الرجوع للنسخة المخزّنة (شبكة بطيئة جدًا)
const NAV_TIMEOUT = 3500;

// الملفات اللي بتتغيّر مع كل نشر. بنسأل عليها الشبكة في كل تحميل بطلب
// شرطي (GitHub بيردّ 304 من غير ما ينزّل الملف)، عشان النشر الجديد
// يتلاحظ فورًا بدل ما يستنى انتهاء صلاحية كاش المتصفح.
const HOT = new Set([
  abs('assets/app.js'),
  abs('assets/app.css'),
  abs('assets/pwa.js'),
  abs('assets/hero.js'),
  abs('assets/images-1.js'),
  abs('assets/images-2.js'),
  abs('assets/images-3.js'),
  abs('assets/images-4.js'),
  abs('site.webmanifest')
]);

/* ---------------------------------------------------------------- install */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);

    // الملفات الصغيرة: من الشبكة مباشرة (reload) عشان نسخة قديمة في
    // كاش المتصفح ما تخبّيش نشرًا جديدًا.
    await Promise.all(SHELL.map(async (url) => {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (err) {
        // ملف ناقص ما يفشّلش التثبيت كله؛ بيتحمّل وقت الاستخدام
      }
    }));

    // ملف التطبيق ٤ ميجا: خده من كاش المتصفح اللي الصفحة لسه مالياه
    // (وضع الكاش الافتراضي) بدل ما تنزّله تاني.
    try {
      await cache.add(new Request(BUNDLE));
    } catch (err) {
      // لو مش موجود في كاش المتصفح، هيتخزّن أول مرة تُطلب فيه (fetch)
    }

    await self.skipWaiting();
  })());
});

/* --------------------------------------------------------------- activate */
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('nabd-') && key !== CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

/* ------------------------------------------------------------------ fetch */
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BASE.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  event.respondWith(handleAsset(request, event));
});

/* الصفحة: الشبكة أولًا (عشان النشر الجديد يظهر فورًا)، والكاش بديل. */
async function handleNavigation(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(INDEX);

  try {
    const fresh = await withTimeout(fetch(request, { cache: 'no-cache' }), NAV_TIMEOUT);
    if (!fresh || !fresh.ok) throw new Error('bad response');

    const changed = cached ? validatorsDiffer(cached, fresh) : false;
    await cache.put(INDEX, fresh.clone());
    if (changed) notifyUpdate();
    return fresh;
  } catch (err) {
    if (cached) return cached;
    return offlinePage();
  }
}

/* الملفات: من الكاش فورًا (بداية سريعة) + تحديث في الخلفية. */
async function handleAsset(request, event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);

  if (cached) {
    event.waitUntil(revalidate(cache, request, cached));
    return noStore(cached);
  }

  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) await cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    return Response.error();
  }
}

/* بنقول للمتصفح ما يخزّنش الرد في كاشه هو، عشان ما يبقاش عندنا
   كاشين: واحد بتاعنا (بنحدّثه) وواحد بتاع المتصفح (بيفضل قديم). */
function noStore(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: headers
  });
}

async function revalidate(cache, request, cached) {
  let fresh;
  try {
    fresh = await fetch(request, HOT.has(new URL(request.url).href) ? { cache: 'no-cache' } : {});
  } catch (err) {
    return;
  }
  if (!fresh || !fresh.ok) return;

  const changed = validatorsDiffer(cached, fresh);
  try {
    await cache.put(request, fresh.clone());
  } catch (err) {
    // مساحة الكاش اتملّت — مش مشكلة، النسخة القديمة لسه شغّالة
  }
  if (changed) notifyUpdate();
}

/* مقارنة سريعة بين النسختين بدون قراءة الـ٤ ميجا */
function validatorsDiffer(a, b) {
  const pairs = [
    ['etag', 'etag'],
    ['last-modified', 'last-modified'],
    ['content-length', 'content-length']
  ];
  for (const [ka, kb] of pairs) {
    const va = a.headers.get(ka);
    const vb = b.headers.get(kb);
    if (va && vb) return va !== vb;
  }
  return false;
}

let pendingUpdate = false;

function notifyUpdate() {
  pendingUpdate = true;
  self.clients.matchAll({ type: 'window' }).then((clients) => {
    clients.forEach((client) => {
      try {
        client.postMessage({ type: 'nabd-update' });
      } catch (err) {}
    });
  });
}

/* لما المستخدم يضغط «تحديث»، الصفحة بتطلب مننا نحدّث الملفات المخزّنة
   الأول وبعدين تعمل reload — كده النسخة الجديدة بتظهر من أول ضغطة. */
self.addEventListener('message', (event) => {
  const data = event.data || {};

  // الصفحة بتسأل أول ما تفتح: فيه تحديث مستني؟ (لو الرسالة اللي بعتناها
  // قبل ما الصفحة تجهز ضاعت، ده بيلقطها.)
  if (data.type === 'nabd-status') {
    if (pendingUpdate && event.source) {
      pendingUpdate = false;
      event.source.postMessage({ type: 'nabd-update' });
    }
    return;
  }

  if (data.type !== 'nabd-refresh') return;
  event.waitUntil((async () => {
    pendingUpdate = false;
    await refreshCached();
    if (event.source) event.source.postMessage({ type: 'nabd-refreshed' });
  })());
});

async function refreshCached() {
  const cache = await caches.open(CACHE);
  const targets = [INDEX, BUNDLE].concat(SHELL, Array.from(HOT));
  await Promise.all(targets.map(async (url) => {
    try {
      const response = await fetch(new Request(url, { cache: 'no-cache' }));
      if (response && response.ok) await cache.put(url, response);
    } catch (err) {
      // مفيش نت؟ نسيب النسخة المخزّنة زي ما هي
    }
  }));
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function offlinePage() {
  const html =
    '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="theme-color" content="#05201b"><title>نبض</title>' +
    '<style>html,body{margin:0;height:100%;background:#05201b;color:#f5f2ea;' +
    'font-family:Segoe UI,Tahoma,system-ui,sans-serif;display:grid;place-items:center;' +
    'text-align:center;padding:24px}h1{font-size:1.25rem;margin:0 0 .5rem}' +
    'p{color:#a9c0b8;margin:0;line-height:1.7}</style></head><body><div>' +
    '<h1>نبض مش محمّل على الجهاز لسه</h1>' +
    '<p>افتح الموقع مرة واحدة وانت متصل بالإنترنت، وبعد كده هيشتغل عادي بدون نت.</p>' +
    '</div></body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}
