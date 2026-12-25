// Christmas theme (holiday season only). Loaded from index.html right after the
// opening animation. To switch the theme off, remove the christmas.css <link>
// and this <script> from public/index.html (see the README).
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('xmas');
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- falling snow on a canvas ----------
  function snow(canvas, opts) {
    var ctx = canvas.getContext('2d');
    var flakes = [];
    var w = 0, h = 0, dpr = 1, last = 0;
    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var want = Math.min(opts.max, Math.round((w * h) / opts.area));
      while (flakes.length < want) flakes.push(make(true));
      flakes.length = want;
    }
    function make(anywhere) {
      return {
        x: Math.random() * w,
        y: anywhere ? Math.random() * h : -10,
        r: opts.minR + Math.random() * (opts.maxR - opts.minR),
        vy: 14 + Math.random() * 26,
        drift: Math.random() * Math.PI * 2,
        a: 0.35 + Math.random() * 0.65,
      };
    }
    function draw(t) {
      if (!canvas.isConnected) return;
      var dt = Math.min(0.05, (t - last) / 1000 || 0);
      last = t;
      ctx.clearRect(0, 0, w, h);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        if (!reduce) {
          f.y += f.vy * dt * (f.r / 2);
          f.drift += dt * 0.8;
          f.x += Math.sin(f.drift) * dt * 12;
          if (f.y > h + 6) { flakes[i] = make(false); continue; }
        }
        ctx.globalAlpha = f.a * opts.alpha;
        ctx.fillStyle = opts.color;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!reduce) requestAnimationFrame(draw);
    }
    size();
    window.addEventListener('resize', size);
    requestAnimationFrame(draw);
  }
  function snowLayer(parent, cls, opts) {
    if (!parent || parent.querySelector(':scope > canvas.' + cls)) return;
    var c = document.createElement('canvas');
    c.className = 'xmas-snow ' + cls;
    c.setAttribute('aria-hidden', 'true');
    parent.insertBefore(c, parent.firstChild);
    snow(c, opts);
  }
  var WHITE = { color: '#ffffff', alpha: 0.9, minR: 1, maxR: 3.2, area: 9000, max: 140 };
  var SOFT = { color: '#9fb2d6', alpha: 0.55, minR: 1, maxR: 2.8, area: 22000, max: 70 };

  // ---------- opening animation: a big Santa cap drops onto the P ----------
  var intro = document.getElementById('intro');
  if (intro) {
    var mark = intro.querySelector('.intro-shift > g');
    if (mark) {
      var ns = 'http://www.w3.org/2000/svg';
      var g = document.createElementNS(ns, 'g');
      g.setAttribute('class', 'xmas-hat');
      g.innerHTML = '<g transform="translate(386 318) rotate(-14) scale(-1.6 1.6)"><path fill="#161c55" stroke="#161c55" stroke-width="20" stroke-linejoin="round" d="M-122 -8 C-118 -80 -92 -150 -48 -196 C-4 -240 64 -262 112 -236 C150 -214 168 -168 182 -122 C150 -150 118 -170 86 -168 C110 -110 124 -54 126 -8 Z"/><rect fill="#161c55" stroke="#161c55" stroke-width="20" stroke-linejoin="round" x="-158" y="-46" width="316" height="84" rx="42"/><circle fill="#161c55" stroke="#161c55" stroke-width="20" stroke-linejoin="round" cx="190" cy="-112" r="46"/><path fill="#d62839" d="M-122 -8 C-118 -80 -92 -150 -48 -196 C-4 -240 64 -262 112 -236 C150 -214 168 -168 182 -122 C150 -150 118 -170 86 -168 C110 -110 124 -54 126 -8 Z"/><path fill="#9e1426" d="M182 -122 C150 -150 118 -170 86 -168 C96 -146 104 -124 110 -100 C130 -124 156 -130 182 -122 Z"/><path fill="#ef4a57" opacity=".55" d="M-84 -40 C-80 -96 -60 -146 -24 -184 C-44 -140 -58 -94 -62 -40 Z"/><rect fill="#ffffff" x="-158" y="-46" width="316" height="84" rx="42"/><path fill="#dfe3ee" d="M-150 14 Q0 44 150 14 A42 42 0 0 1 116 38 H-116 A42 42 0 0 1 -150 14 Z"/><circle fill="#ffffff" cx="190" cy="-112" r="46"/><circle fill="#dfe3ee" cx="202" cy="-98" r="24" opacity=".7"/></g>';
      mark.appendChild(g);
    }
    // The name slides out as Christmas wreath letters.
    var word = intro.querySelector('.intro-shift > image');
    if (word) word.setAttribute('href', '/christmas/prime-wreath-intro.png');
    var hello = intro.querySelector('.intro-greet span');
    if (hello) hello.textContent = 'Merry Christmas,';
    snowLayer(intro, 'xmas-snow-intro', WHITE);
  }

  // ---------- the rest of the app ----------
  var SWAP = {
    '/logo-mark.png': '/christmas/logo-mark.png',
    '/prime-square.png': '/christmas/prime-square.png',
    '/prime-wordmark-white.png': '/christmas/prime-wreath-white.png',
    '/prime-wordmark.png': '/christmas/prime-wreath.png',
  };
  function dress(scope) {
    var imgs = scope.querySelectorAll ? scope.querySelectorAll('img') : [];
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var src = img.getAttribute('src');
      if (SWAP[src]) {
        img.setAttribute('src', SWAP[src]);
        if (src.indexOf('wordmark') !== -1) img.classList.add('xmas-wreath');
      }
    }
    // On phones the sign-in page shows the wreath name instead of the small square logo.
    var mobile = scope.querySelector && scope.querySelector('img.auth-mobile-logo:not(.xmas-wreath)');
    if (mobile) { mobile.setAttribute('src', '/christmas/prime-wreath.png'); mobile.setAttribute('alt', 'Prime Team'); mobile.classList.add('xmas-wreath'); }
    var brand = scope.querySelector && scope.querySelector('.auth-brand');
    if (brand) snowLayer(brand, 'xmas-snow-auth', WHITE);
  }
  function lights() {
    var el = document.querySelector('.xmas-lights');
    if (!el) {
      el = document.createElement('div');
      el.className = 'xmas-lights';
      el.setAttribute('aria-hidden', 'true');
      document.body.appendChild(el);
    }
    var gap = 46;
    var n = Math.ceil(window.innerWidth / gap) + 1;
    var colors = ['r', 'g', 'y', 'b'];
    var wire = '';
    var bulbs = '';
    for (var i = 0; i < n; i++) {
      var x = i * gap;
      wire += (i ? ' ' : 'M0 2') + ' Q' + (x + gap / 2) + ' 14 ' + (x + gap) + ' 2';
      bulbs += '<i class="b-' + colors[i % 4] + '" style="left:' + (x + gap / 2 - 4) + 'px;animation-delay:' + ((i % 5) * 0.37).toFixed(2) + 's"></i>';
    }
    el.innerHTML = '<svg width="' + n * gap + '" height="16"><path d="' + wire + '"/></svg>' + bulbs;
  }
  function start() {
    snowLayer(document.body, 'xmas-snow-app', SOFT);
    lights();
    var t;
    window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(lights, 150); });
    dress(document);
    new MutationObserver(function (list) {
      for (var i = 0; i < list.length; i++) {
        var added = list[i].addedNodes;
        for (var j = 0; j < added.length; j++) if (added[j].nodeType === 1) dress(added[j].parentNode || added[j]);
      }
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
