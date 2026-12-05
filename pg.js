/* Polygraph pages: the small script behind the guide, press kit, licence and refunds pages.
   Everything here is an extra: with scripts off the pages read the same, the clips show their
   posters with ordinary controls, and every link works. */
(function () {
  var doc = document, still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  function all(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function make(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  /* the tape: scanlines and a slow tracking band over every page, as on the home page */
  var fx = make('div', 'tape-fx'); fx.setAttribute('aria-hidden', 'true'); doc.body.appendChild(fx);

  /* Words this script writes into a page, for the translated copies under /polygraph/<lang>/.
     English is the default and stays as it was; {n} and {m} are numbers. */
  var WORDS = {
    de: { soon: 'Ab 8. Dezember erhältlich. Hinterlass deine E-Mail-Adresse, und wir sagen dir Bescheid, sobald es da ist.',
          play: 'Clip abspielen: ', pause: 'Clip anhalten: ', clip: 'Clip: ', find: 'Budget suchen ', free: 'Nur die fünf aus Free',
          all: 'Alle {n} Budgets', none: 'Kein Budget passt', some: '{n} von {m} Budgets' },
    es: { soon: 'A la venta desde el 8 de diciembre. Deja tu correo y te avisamos en cuanto salga.',
          play: 'Reproducir el clip: ', pause: 'Pausar el clip: ', clip: 'Clip: ', find: 'Busca un presupuesto ', free: 'Solo los cinco de Free',
          all: 'Los {n} presupuestos', none: 'Ningún presupuesto coincide', some: '{n} de {m} presupuestos' },
    fr: { soon: 'En vente à partir du 8 décembre. Laissez votre e-mail et nous vous préviendrons dès sa sortie.',
          play: 'Lire le clip\u00a0: ', pause: 'Mettre en pause le clip\u00a0: ', clip: 'Clip\u00a0: ', find: 'Chercher un budget ', free: 'Seulement les cinq de Free',
          all: 'Les {n} budgets', none: 'Aucun budget ne correspond', some: '{n} budgets sur {m}' },
    'pt-BR': { soon: 'À venda a partir de 8 de dezembro. Deixe seu e-mail e avisamos assim que sair.',
          play: 'Reproduzir o clipe: ', pause: 'Pausar o clipe: ', clip: 'Clipe: ', find: 'Buscar um orçamento ', free: 'Só os cinco do Free',
          all: 'Todos os {n} orçamentos', none: 'Nenhum orçamento encontrado', some: '{n} de {m} orçamentos' },
    ja: { soon: '12月8日発売です。メールアドレスを登録すると、発売時にお知らせします。',
          play: 'クリップを再生：', pause: 'クリップを一時停止：', clip: 'クリップ：', find: '予算を探す ', free: 'Freeの5件だけ表示',
          all: '全{n}件の予算', none: '一致する予算はありません', some: '{m}件中{n}件の予算' },
    it: { soon: 'In vendita dall\'8 dicembre. Lascia la tua email e ti avvisiamo appena esce.',
          play: 'Riproduci il clip: ', pause: 'Metti in pausa il clip: ', clip: 'Clip: ', find: 'Cerca un budget ', free: 'Solo i cinque di Free',
          all: 'Tutti i {n} budget', none: 'Nessun budget corrisponde', some: '{n} budget su {m}' },
    nl: { soon: 'Te koop vanaf 8 december. Laat je e-mailadres achter en we laten het je weten zodra hij uit is.',
          play: 'Clip afspelen: ', pause: 'Clip pauzeren: ', clip: 'Clip: ', find: 'Zoek een budget ', free: 'Alleen de vijf uit Free',
          all: 'Alle {n} budgetten', none: 'Geen budget gevonden', some: '{n} van {m} budgetten' },
    pl: { soon: 'W sprzedaży od 8 grudnia. Zostaw e-mail, a damy znać, gdy tylko się pojawi.',
          play: 'Odtwórz klip: ', pause: 'Wstrzymaj klip: ', clip: 'Klip: ', find: 'Znajdź budżet ', free: 'Tylko pięć z Free',
          all: 'Wszystkie budżety ({n})', none: 'Żaden budżet nie pasuje', some: '{n} z {m} budżetów' },
    cs: { soon: 'V prodeji od 8. prosince. Nechte nám e-mail a dáme vám vědět, jakmile vyjde.',
          play: 'Přehrát klip: ', pause: 'Pozastavit klip: ', clip: 'Klip: ', find: 'Najít rozpočet ', free: 'Jen pět z edice Free',
          all: 'Všechny rozpočty ({n})', none: 'Žádný rozpočet neodpovídá', some: '{n} z {m} rozpočtů' },
    tr: { soon: '8 Aralık\'tan itibaren satışta. E-postanızı bırakın, çıktığı anda size haber verelim.',
          play: 'Klibi oynat: ', pause: 'Klibi duraklat: ', clip: 'Klip: ', find: 'Bütçe arayın ', free: 'Yalnızca Free\'deki beş bütçe',
          all: '{n} bütçenin tümü', none: 'Eşleşen bütçe yok', some: '{m} bütçeden {n} tanesi' },
    ru: { soon: 'В продаже с 8 декабря. Оставьте почту, и мы сообщим, как только он выйдет.',
          play: 'Воспроизвести клип: ', pause: 'Приостановить клип: ', clip: 'Клип: ', find: 'Найти бюджет ', free: 'Только пять из Free',
          all: 'Все бюджеты: {n}', none: 'Подходящих бюджетов нет', some: '{n} из {m} бюджетов' },
    uk: { soon: 'У продажу з 8 грудня. Залиште пошту, і ми повідомимо, щойно він вийде.',
          play: 'Відтворити кліп: ', pause: 'Призупинити кліп: ', clip: 'Кліп: ', find: 'Знайти бюджет ', free: 'Лише п’ять із Free',
          all: 'Усі бюджети: {n}', none: 'Відповідних бюджетів немає', some: '{n} з {m} бюджетів' },
    ko: { soon: '12월 8일부터 판매합니다. 이메일을 남겨 주시면 출시되는 즉시 알려 드립니다.',
          play: '클립 재생: ', pause: '클립 일시 정지: ', clip: '클립: ', find: '예산 찾기 ', free: 'Free의 5개만',
          all: '예산 {n}개 전체', none: '일치하는 예산이 없습니다', some: '예산 {m}개 중 {n}개' },
    'zh-Hans': { soon: '12月8日开售。留下你的邮箱，发布后我们会第一时间通知你。',
          play: '播放片段：', pause: '暂停片段：', clip: '片段：', find: '查找预算 ', free: '只看 Free 中的五个',
          all: '全部 {n} 个预算', none: '没有匹配的预算', some: '{m} 个预算中的 {n} 个' },
    'zh-Hant': { soon: '12月8日開賣。留下你的電子郵件，推出後我們會第一時間通知你。',
          play: '播放片段：', pause: '暫停片段：', clip: '片段：', find: '搜尋預算 ', free: '只看 Free 中的五個',
          all: '全部 {n} 個預算', none: '沒有符合的預算', some: '{m} 個預算中的 {n} 個' },
    id: { soon: 'Dijual mulai 8 Desember. Tinggalkan email Anda dan kami kabari begitu rilis.',
          play: 'Putar klip: ', pause: 'Jeda klip: ', clip: 'Klip: ', find: 'Cari anggaran ', free: 'Hanya lima yang ada di Free',
          all: 'Semua {n} anggaran', none: 'Tidak ada anggaran yang cocok', some: '{n} dari {m} anggaran' },
    vi: { soon: 'Mở bán từ ngày 8 tháng 12. Để lại email và chúng tôi sẽ báo bạn ngay khi ra mắt.',
          play: 'Phát clip: ', pause: 'Tạm dừng clip: ', clip: 'Clip: ', find: 'Tìm ngân sách ', free: 'Chỉ năm ngân sách trong Free',
          all: 'Tất cả {n} ngân sách', none: 'Không có ngân sách nào khớp', some: '{n} trên {m} ngân sách' }
  }[doc.documentElement.lang] || {};
  function say(key, en, n, m) { return (WORDS[key] || en).replace('{n}', n).replace('{m}', m); }

  /* ---------- launch: Tuesday, December 8, 2026 at 18:00 Istanbul time (15:00 UTC) ----------
     The same moment and rules as /assets/js/launch.js on the main site, so change both together.
     Before launch a store link leads to the email sign-up under "Polygraph Pro comes out on December 8" on the home page.
     Superhive publishes by itself at 9am Central and its buttons wait ten more minutes. Blender Extensions goes
     live when its review passes: set EXTENSIONS_LIVE to true once https://extensions.blender.org/add-ons/polygraph/
     opens for everyone. After launch a store that isn't open yet loses its button; the Gumroad one beside it stays. */
  var LAUNCH = Date.UTC(2026, 11, 8, 15), SUPERHIVE_OPENS = LAUNCH + 10 * 60 * 1000, EXTENSIONS_LIVE = true;
  var now = Date.now(), launched = now >= LAUNCH;
  all('a[href*="gumroad.com/l/"], a[href*="superhivemarket.com/products/"], a[href*="extensions.blender.org/add-ons/"]').forEach(function (a) {
    var h = a.href;
    var open = h.indexOf('extensions.blender.org') > -1 ? EXTENSIONS_LIVE : h.indexOf('superhivemarket.com') > -1 ? now >= SUPERHIVE_OPENS : launched;
    if (open) return;
    if (launched) { a.style.display = 'none'; return; }
    a.setAttribute('href', '/#news');
    a.title = say('soon', 'On sale from December 8. Leave your email and we\'ll tell you the moment it is out.');
  });

  /* Opened straight from a folder (file://) a link to "license/" shows a file listing, not the page.
     Point such links at the index.html inside. On the web the addresses stay clean. */
  if (location.protocol === 'file:') {
    all('a[href]').forEach(function (a) {
      var h = a.getAttribute('href');
      if (/^(https?:|mailto:|#)/.test(h)) return;
      var m = h.match(/^([^#?]*)(#.*)?$/); if (!m) return;
      if (m[1] === '' || /\/$/.test(m[1]) || m[1] === '.' || m[1] === '..') a.setAttribute('href', m[1].replace(/\/?$/, '/') + 'index.html' + (m[2] || ''));
    });
  }

  /* ---------- clips ----------
     The short loops play, muted, while they are on screen, with nothing to stop them.
     For anyone who has asked for less motion nothing starts by itself: the poster shows, with controls. */
  var loops = all('video.loop'), io = null;
  function play(v) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
  loops.forEach(function (v, i) {
    var box = make('div', 'loopbox'); v.parentNode.insertBefore(box, v); box.appendChild(v);
    var cap = v.closest('figure') && v.closest('figure').querySelector('figcaption b');
    var name = cap ? cap.textContent.replace(/\.$/, '') : 'clip ' + (i + 1);
    v.setAttribute('aria-label', say('clip', 'Clip: ') + name);
    /* a click on the picture opens it full screen, to read the panel up close */
    v.addEventListener('click', function () {
      if (v.controls) return;
      if (doc.fullscreenElement) { doc.exitFullscreen(); return; }
      if (v.requestFullscreen) { var p = v.requestFullscreen(); if (p && p.catch) p.catch(function () {}); }
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    });
  });
  /* leaving full screen never leaves a clip stopped */
  function resume() { loops.forEach(function (v) { if (v.paused && !v.controls) { var r = v.getBoundingClientRect(); if (r.bottom > 0 && r.top < window.innerHeight) play(v); } }); }
  doc.addEventListener('fullscreenchange', function () { if (!doc.fullscreenElement) setTimeout(resume, 60); });
  loops.forEach(function (v) { v.addEventListener('webkitendfullscreen', function () { setTimeout(resume, 60); }); });
  function setup() {
    if (io) { io.disconnect(); io = null; }
    if (!loops.length) return;
    if (still && still.matches) { loops.forEach(function (v) { v.pause(); v.controls = true; }); return; }
    loops.forEach(function (v) { v.controls = false; v.muted = true; });
    if (!('IntersectionObserver' in window)) return;
    io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.preload = 'auto'; play(e.target); } else e.target.pause();
      });
    }, { threshold: 0.35 });
    loops.forEach(function (v) { io.observe(v); });
  }
  setup();
  if (still && still.addEventListener) still.addEventListener('change', setup);

  /* ---------- contents: mark the section being read ---------- */
  var links = all('.index a[href^="#"]'), secs = links.map(function (a) { return doc.getElementById(a.getAttribute('href').slice(1)); });
  if (links.length && 'IntersectionObserver' in window) {
    var seen = {}, spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { seen[e.target.id] = e.isIntersecting; });
      var hit = -1; secs.forEach(function (s, i) { if (s && seen[s.id] && hit < 0) hit = i; });
      if (hit < 0) return;
      links.forEach(function (a, i) { if (i === hit) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    }, { rootMargin: '-15% 0px -70% 0px' });
    secs.forEach(function (s) { if (s) spy.observe(s); });
  }

  /* ---------- budgets: find one by name, or show only the ones in Free ---------- */
  var table = doc.querySelector('section#budgets table.budgets');
  if (table) {
    var rows = all('tbody tr', table), wrap = table.closest('.tablewrap') || table;
    var bar = make('div', 'finder'), l1 = make('label', '', say('find', 'Find a budget ')), q = make('input'), l2 = make('label'), free = make('input'), out = make('output');
    q.type = 'search'; q.placeholder = 'Quest, VRChat, Roblox…'; q.autocomplete = 'off'; q.spellcheck = false; l1.appendChild(q);
    free.type = 'checkbox'; l2.appendChild(free); l2.appendChild(doc.createTextNode(say('free', 'Only the five in Free')));
    out.setAttribute('aria-live', 'polite');
    bar.appendChild(l1); bar.appendChild(l2); bar.appendChild(out); wrap.parentNode.insertBefore(bar, wrap);
    var sift = function () {
      var flat = function (t) { return t.replace(/\s+/g, ' ').toLowerCase(); };   // \s takes in the no-break spaces in figures
      var s = flat(q.value.trim()), n = 0;
      rows.forEach(function (r) {
        var ok = (!s || flat(r.textContent).indexOf(s) >= 0) && (!free.checked || r.querySelector('.tag.free'));
        r.hidden = !ok; if (ok) n++;
      });
      out.textContent = n === rows.length ? say('all', 'All {n} budgets', n) : n === 0 ? say('none', 'No budget matches') : say('some', '{n} of {m} budgets', n, rows.length);
    };
    q.addEventListener('input', sift); free.addEventListener('change', sift); sift();
  }

  /* ---------- press kit: copy the ready-made descriptions ---------- */
  if (navigator.clipboard && navigator.clipboard.writeText) {
    all('blockquote.copy').forEach(function (bq) {
      var b = make('button', 'copy-btn', 'COPY THIS TEXT'); b.type = 'button'; bq.appendChild(b);
      b.addEventListener('click', function () {
        navigator.clipboard.writeText(bq.querySelector('p').textContent.trim()).then(function () {
          b.textContent = 'COPIED ✓'; setTimeout(function () { b.textContent = 'COPY THIS TEXT'; }, 2200);
        }, function () { b.textContent = 'COULD NOT COPY. SELECT IT INSTEAD.'; });
      });
    });
  }
})();
