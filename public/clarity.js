(function () {
  var CONSENT_KEY = 'courtordered-clarity-consent';
  var ALLOWED_STATIC = {
    '/': 'en',
    '/es': 'es',
    '/courses': 'en',
    '/es/cursos': 'es',
    '/guides': 'en',
    '/es/guias': 'es',
    '/faq': 'en',
    '/es/preguntas-frecuentes': 'es',
    '/about': 'en',
    '/es/acerca-de': 'es',
    '/partners': 'en',
    '/es/aliados': 'es',
    '/refunds': 'en',
    '/es/reembolsos': 'es',
    '/privacy': 'en',
    '/es/privacidad': 'es',
    '/terms': 'en',
    '/es/terminos': 'es',
    '/accessibility': 'en',
    '/es/accesibilidad': 'es'
  };
  var SENSITIVE_KEYS = {
    order: 1, checkout: 1, library: 1, google: 1, trial: 1, token: 1, verify: 1,
    course: 1, method: 1, email: 1, password: 1, code: 1, state: 1, session: 1,
    reset: 1, signin: 1, app: 1, payerid: 1, payment: 1
  };
  var SENSITIVE_HASH = /(?:^|[?#&])(?:token|email|password|order|checkout|session|auth|reset)=/i;
  var PRIVATE_HASH = /^(signin|checkout|trial|library|admin|lesson|account|app)(?:$|[=/?&])/i;
  var recorderLoaded = false;
  var banner = null;

  function normalizePath(pathname) {
    var raw = String(pathname || '/').split('?')[0].split('#')[0] || '/';
    if (raw === '/') return '/';
    return raw.replace(/\/+$/, '') || '/';
  }

  function allowedPath(pathname) {
    var path = normalizePath(pathname);
    if (ALLOWED_STATIC[path]) return true;
    if (/^\/guides\/[^/]+$/.test(path) || /^\/es\/guias\/[^/]+$/.test(path)) return true;
    if (/^\/courses\/[^/]+$/.test(path) || /^\/es\/cursos\/[^/]+$/.test(path)) return true;
    return false;
  }

  function sensitiveLocation(search, hash) {
    var params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    var found = false;
    params.forEach(function (_value, key) {
      if (SENSITIVE_KEYS[String(key).toLowerCase()]) found = true;
    });
    if (found) return true;
    var fragment = String(hash || '');
    if (!fragment || fragment === '#') return false;
    if (PRIVATE_HASH.test(fragment.replace(/^#/, ''))) return true;
    return SENSITIVE_HASH.test(fragment);
  }

  function allowedLocation(loc) {
    loc = loc || window.location;
    return allowedPath(loc.pathname) && !sensitiveLocation(loc.search, loc.hash);
  }

  function projectId() {
    var meta = document.querySelector('meta[name="co-clarity-id"]');
    var id = meta && meta.getAttribute('content') ? String(meta.getAttribute('content')).trim() : '';
    return /^[A-Za-z0-9]+$/.test(id) ? id : '';
  }

  function privacyOptOut() {
    try {
      if (navigator.globalPrivacyControl === true) return true;
    } catch (error) { /* ignore */ }
    var dnt = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
    return dnt === '1' || dnt === 'yes';
  }

  function readConsent() {
    try { return localStorage.getItem(CONSENT_KEY) || ''; } catch (error) { return ''; }
  }

  function writeConsent(value) {
    try { localStorage.setItem(CONSENT_KEY, value); } catch (error) { /* ignore */ }
  }

  function spanish() {
    return document.documentElement.lang === 'es' || normalizePath(location.pathname) === '/es' || location.pathname.indexOf('/es/') === 0;
  }

  function copy() {
    if (spanish()) {
      return {
        title: 'Analítica opcional',
        body: 'Podemos usar Microsoft Clarity solo en páginas públicas de marketing, preguntas frecuentes e información de cursos a la venta. No se usa en sesiones con cuenta iniciada, lecciones, certificados ni pagos. Clarity no recibe tu nombre, correo ni identificador de cuenta.',
        accept: 'Aceptar analítica',
        decline: 'Rechazar',
        withdraw: 'Retirar consentimiento',
        choices: 'Opciones de analítica',
        privacy: 'Política de privacidad',
        privacyHref: '/es/privacidad/'
      };
    }
    return {
      title: 'Optional analytics',
      body: 'We can use Microsoft Clarity only on public marketing, FAQ, and sellable course-information pages. It does not run on signed-in sessions, lessons, certificates, or payments. Clarity does not receive your name, email, or account ID.',
      accept: 'Accept analytics',
      decline: 'Decline',
      withdraw: 'Withdraw consent',
      choices: 'Analytics choices',
      privacy: 'Privacy Policy',
      privacyHref: '/privacy/'
    };
  }

  function maskForms(root) {
    var scope = root || document;
    var forms = scope.querySelectorAll ? scope.querySelectorAll('form') : [];
    for (var i = 0; i < forms.length; i += 1) forms[i].setAttribute('data-clarity-mask', 'true');
    var fields = scope.querySelectorAll ? scope.querySelectorAll('input, textarea, select') : [];
    for (var j = 0; j < fields.length; j += 1) fields[j].setAttribute('data-clarity-mask', 'true');
  }

  function applyConsentGranted() {
    if (typeof window.clarity !== 'function') return;
    window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
  }

  function applyConsentDenied() {
    if (typeof window.clarity !== 'function') return;
    window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
    window.clarity('consent', false);
  }

  function hardNavigate(url) {
    window.location.assign(url);
  }

  function leaveIfPrivate(url) {
    if (!recorderLoaded) return false;
    var next;
    try { next = new URL(url || location.href, location.origin); } catch (error) { return false; }
    if (allowedLocation(next)) return false;
    hardNavigate(next.pathname + next.search + next.hash);
    return true;
  }

  function installBoundary() {
    var wrap = function (original) {
      return function (state, title, url) {
        if (url != null && leaveIfPrivate(url)) return;
        return original.apply(this, arguments);
      };
    };
    history.pushState = wrap(history.pushState.bind(history));
    history.replaceState = wrap(history.replaceState.bind(history));
    window.addEventListener('popstate', function () {
      if (recorderLoaded && !allowedLocation(location)) location.reload();
    });
    window.addEventListener('hashchange', function () {
      if (recorderLoaded && !allowedLocation(location)) location.reload();
    });
  }

  function loadRecorder(id) {
    if (recorderLoaded || !id || !allowedLocation(location) || privacyOptOut()) return;
    window.clarity = window.clarity || function () {
      (window.clarity.q = window.clarity.q || []).push(arguments);
    };
    var script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.clarity.ms/tag/' + id;
    script.onload = function () {
      applyConsentGranted();
      maskForms(document);
    };
    document.head.appendChild(script);
    recorderLoaded = true;
    document.documentElement.setAttribute('data-clarity-recorder', 'on');
    maskForms(document);
    installBoundary();
    if (window.MutationObserver) {
      var observer = new MutationObserver(function () { maskForms(document); });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  function removeBanner() {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    banner = null;
  }

  function showBanner(force) {
    if (!projectId() || !allowedLocation(location) || privacyOptOut()) return;
    if (!force && (readConsent() === 'granted' || readConsent() === 'denied')) return;
    removeBanner();
    var text = copy();
    banner = document.createElement('section');
    banner.className = 'clarity-consent no-print';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-labelledby', 'clarity-consent-title');
    banner.setAttribute('data-clarity-mask', 'true');
    banner.innerHTML = '<h2 id="clarity-consent-title"></h2><p></p><p><a></a></p><div class="clarity-consent-actions"></div>';
    banner.querySelector('h2').textContent = text.title;
    banner.querySelector('p').textContent = text.body;
    var link = banner.querySelector('a');
    link.href = text.privacyHref;
    link.textContent = text.privacy;
    var actions = banner.querySelector('.clarity-consent-actions');
    var accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'clarity-accept';
    accept.textContent = text.accept;
    var decline = document.createElement('button');
    decline.type = 'button';
    decline.textContent = text.decline;
    actions.appendChild(accept);
    actions.appendChild(decline);
    if (readConsent() === 'granted') {
      var withdraw = document.createElement('button');
      withdraw.type = 'button';
      withdraw.textContent = text.withdraw;
      actions.appendChild(withdraw);
      withdraw.addEventListener('click', function () {
        writeConsent('denied');
        applyConsentDenied();
        location.reload();
      });
    }
    accept.addEventListener('click', function () {
      writeConsent('granted');
      removeBanner();
      loadRecorder(projectId());
    });
    decline.addEventListener('click', function () {
      writeConsent('denied');
      applyConsentDenied();
      removeBanner();
    });
    document.body.appendChild(banner);
    accept.focus();
  }

  function addChoicesControl() {
    if (!projectId() || privacyOptOut()) return;
    var footer = document.querySelector('.footer-links');
    if (!footer || footer.querySelector('.clarity-choices')) return;
    var text = copy();
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'clarity-choices';
    button.textContent = text.choices;
    button.addEventListener('click', function () { showBanner(true); });
    footer.appendChild(button);
  }

  function signedInThen(callback) {
    fetch('/api/me', { credentials: 'same-origin' }).then(function (response) {
      return response.json();
    }).then(function (account) {
      callback(Boolean(account && account.email));
    }).catch(function () {
      callback(false);
    });
  }

  window.courtorderedClarity = {
    active: function () { return recorderLoaded; },
    allowed: allowedLocation,
    leavePrivate: function (url) {
      if (!recorderLoaded) return false;
      hardNavigate(url || location.href);
      return true;
    },
    maskForms: maskForms
  };

  function start() {
    var id = projectId();
    if (!id) return;
    if (!allowedLocation(location)) return;
    maskForms(document);
    signedInThen(function (signedIn) {
      if (signedIn) return;
      if (privacyOptOut()) {
        writeConsent('denied');
        return;
      }
      addChoicesControl();
      var consent = readConsent();
      if (consent === 'granted') loadRecorder(id);
      else if (consent !== 'denied') showBanner(false);
      var tries = 0;
      var timer = setInterval(function () {
        addChoicesControl();
        tries += 1;
        if (tries > 20) clearInterval(timer);
      }, 250);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
