/*
  نبض — تسجيل الـ service worker + زر التثبيت + شريط التحديث.
  ملف مستقل، مالوش علاقة بكود الموقع: ما بيعملش أي تغيير في الـ DOM
  غير إنه يضيف زرين صغيرين تحت (زر التثبيت وزر التحديث).
*/
(function () {
  'use strict';

  var DISMISS_KEY = 'nabd-install-dismissed';
  var INSTALL_ID = 'nabd-install-pill';
  var UPDATE_ID = 'nabd-update-pill';
  var STACK_ID = 'nabd-pill-stack';

  var standalone =
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  /* ------------------------------------------------------ خدمة التخزين */

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {});
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(function () {});
      }
    });

    navigator.serviceWorker.addEventListener('message', function (event) {
      if (event.data && event.data.type === 'nabd-update') showUpdatePill();
    });

    // لو الـ service worker لقط تحديث قبل ما الصفحة تجهز، بنسأله بنفسنا
    var askForUpdate = function () {
      var controller = navigator.serviceWorker.controller;
      if (controller) {
        try { controller.postMessage({ type: 'nabd-status' }); } catch (err) {}
      }
    };
    askForUpdate();
    navigator.serviceWorker.addEventListener('controllerchange', askForUpdate);
  }

  /* ------------------------------------------------------------ الشكل */

  function pillStack() {
    var stack = document.getElementById(STACK_ID);
    if (stack) return stack;
    stack = document.createElement('div');
    stack.id = STACK_ID;
    stack.style.cssText = [
      'position:fixed',
      'left:0',
      'right:0',
      'bottom:calc(env(safe-area-inset-bottom, 0px) + 5rem)',
      'display:flex',
      'flex-direction:column',
      'align-items:center',
      'gap:8px',
      'z-index:40',
      'pointer-events:none',
      'padding:0 12px'
    ].join(';');
    document.body.appendChild(stack);
    return stack;
  }

  function stylePill(el, accent) {
    el.style.cssText = [
      'pointer-events:auto',
      'display:inline-flex',
      'align-items:center',
      'gap:8px',
      'max-width:100%',
      'padding:9px 13px',
      'border-radius:999px',
      'border:1px solid ' + (accent || 'var(--accent, #34c39c)'),
      'background:var(--surface2, #103b33)',
      'color:var(--text, #f5f2ea)',
      'font-family:inherit',
      'font-size:13.5px',
      'font-weight:600',
      'line-height:1.2',
      'box-shadow:0 8px 24px rgba(0,0,0,.45)',
      'cursor:pointer',
      '-webkit-tap-highlight-color:transparent'
    ].join(';');
  }

  function icon(path) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', path);
    svg.appendChild(p);
    return svg;
  }

  /* -------------------------------------------------------- زر التثبيت */

  var deferredPrompt = null;

  function installDismissed() {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function rememberDismissal() {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch (err) {}
  }

  function removeInstallPill() {
    var el = document.getElementById(INSTALL_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function showInstallPill() {
    if (standalone || installDismissed()) return;
    if (document.getElementById(INSTALL_ID)) return;

    var wrap = document.createElement('div');
    wrap.id = INSTALL_ID;
    wrap.style.cssText = 'pointer-events:auto;display:inline-flex;align-items:center;gap:4px';

    var install = document.createElement('button');
    install.type = 'button';
    install.setAttribute('aria-label', 'تثبيت نبض على الجهاز');
    stylePill(install);
    install.appendChild(icon('M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2'));
    var label = document.createElement('span');
    label.textContent = 'ثبّت نبض كتطبيق';
    install.appendChild(label);

    install.addEventListener('click', function () {
      if (!deferredPrompt) {
        removeInstallPill();
        return;
      }
      var prompt = deferredPrompt;
      deferredPrompt = null;
      try {
        prompt.prompt();
      } catch (err) {
        removeInstallPill();
        return;
      }
      prompt.userChoice.then(function (choice) {
        if (choice && choice.outcome === 'accepted') {
          removeInstallPill();
        } else {
          rememberDismissal();
          removeInstallPill();
        }
      }).catch(function () {
        removeInstallPill();
      });
    });

    var close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'إخفاء زر التثبيت');
    stylePill(close, 'var(--border, #1e4a41)');
    close.style.padding = '9px';
    close.appendChild(icon('M6 6l12 12M18 6L6 18'));

    close.addEventListener('click', function () {
      rememberDismissal();
      removeInstallPill();
    });

    wrap.appendChild(install);
    wrap.appendChild(close);
    pillStack().appendChild(wrap);
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    showInstallPill();
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    removeInstallPill();
  });

  /* ------------------------------------------------------ شريط التحديث */

  function showUpdatePill() {
    if (document.getElementById(UPDATE_ID)) return;

    var button = document.createElement('button');
    button.type = 'button';
    button.id = UPDATE_ID;
    button.setAttribute('aria-label', 'تحميل نسخة جديدة من نبض');
    stylePill(button, 'var(--gold, #dcbc77)');
    button.appendChild(icon('M12 4v10m0 0l-4-4m4 4l4-4M4 18h16'));

    var text = document.createElement('span');
    text.textContent = 'فيه نسخة جديدة من نبض — اضغط للتحديث';
    button.appendChild(text);

    button.addEventListener('click', function () {
      text.textContent = 'بيحدّث…';
      button.disabled = true;

      var controller = navigator.serviceWorker && navigator.serviceWorker.controller;
      if (!controller) {
        window.location.reload();
        return;
      }

      var finished = false;
      var go = function () {
        if (finished) return;
        finished = true;
        window.location.reload();
      };

      navigator.serviceWorker.addEventListener('message', function (event) {
        if (event.data && event.data.type === 'nabd-refreshed') go();
      });

      try {
        controller.postMessage({ type: 'nabd-refresh' });
      } catch (err) {
        go();
      }
      window.setTimeout(go, 8000);
    });

    pillStack().appendChild(button);
  }
})();
