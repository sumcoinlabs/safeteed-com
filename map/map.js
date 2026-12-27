(function () {
  'use strict';

  // Status presentation: strictly red / yellow / green, always in plain English.
  var STATUS = {
    unverified:      {tone: 'green',  color: '#22c55e', label: 'Checked – No Active Alerts',
                      takeaway: 'Community scan history shows no active alerts for this place. That is encouraging, but it is not a guarantee.'},
    community_noted: {tone: 'yellow', color: '#eab308', label: 'Questionable – Community Noted',
                      takeaway: 'One or more guests noted something worth a closer look. Treat it as a heads-up and do your own quick check.'},
    under_review:    {tone: 'yellow', color: '#eab308', label: 'Questionable – Under Review',
                      takeaway: 'Reports about this place are being reviewed. Until that review is finished, take normal precautions.'},
    disputed:        {tone: 'yellow', color: '#eab308', label: 'Questionable – Disputed',
                      takeaway: 'The host has disputed the reports about this place, so the picture is not settled yet.'},
    verified_alert:  {tone: 'red',    color: '#ef4444', label: 'Verified Alert',
                      takeaway: 'Multiple guests, or a moderator-reviewed submission, flagged a concern here. Inspect the room carefully before you settle in.'}
  };
  var TONE_HEAD = {green: 'Checked', yellow: 'Questionable', red: 'Verified Alert'};
  var CATEGORY = {
    suspected_hidden_camera: 'Suspected hidden camera',
    suspected_recording_device: 'Suspected recording device',
    suspicious_device_observed: 'Suspicious device noticed',
    other_safety_concern: 'Other safety concern'
  };
  var STATUSES = ['verified_alert', 'under_review', 'disputed', 'community_noted', 'unverified'];
  var API = '/sweeper-api/api/v1/public';
  var ASSETS = '/sweeper-map/demo-assets/';
  var US_CENTER = [39.8, -98.5];
  var pins = [];
  var markers = {};
  var toneFilter = '';
  var userMovedMap = false;
  var gpsUsed = false;
  var remaining = 3;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
    });
  }
  function info(s) { return STATUS[s] || STATUS.unverified; }
  function addressOf(p) {
    if (p.address_display) return p.address_display;
    if (p.label) return String(p.label).replace(/^\[DEMO\]\s*/, '');
    return p.area || ('Property ' + String(p.id).slice(0, 8));
  }
  function coordsOf(p) { return Number(p.lat).toFixed(5) + ', ' + Number(p.lng).toFixed(5); }
  function demoTag(p) { return p.is_demo ? '<span class="demo-tag">DEMO</span>' : ''; }
  function badge(s) { return '<span class="badge s-' + esc(s) + '">' + esc(info(s).label) + '</span>'; }
  // Plain-English version of the API disclaimer so visitors never see raw status codes.
  var PLAIN_DISCLAIMER = 'Community reports are unverified observations shared voluntarily by guests. ' +
    'A Verified Alert means at least three different guests reported a concern, or a moderator reviewed the submitted evidence. ' +
    'It is not proof of wrongdoing, and no status means a place is clean, safe, or free of hidden cameras. Hosts may dispute any listing.';

  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return esc(iso);
    return esc(d.toLocaleDateString('en-US', {year: 'numeric', month: 'short', day: 'numeric'}));
  }

  if (new URLSearchParams(location.search).get('embed') === '1') document.body.classList.add('embed');

  // ---- Map and base layers -------------------------------------------------
  var map = L.map('map', {worldCopyJump: true, tapTolerance: 25}).setView(US_CENTER, 4);
  var bases = {
    // Carto basemaps now stamp "API KEY REQUIRED" on every tile, so Dark and Light use
    // free OpenStreetMap tiles; Dark is darkened with a CSS filter on the tile pane only.
    dark: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }),
    light: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }),
    satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community'
    })
  };
  var currentBase = 'dark';
  bases.dark.addTo(map);
  var mapEl = document.getElementById('map');
  mapEl.classList.add('base-dark');
  var layer = L.layerGroup().addTo(map);

  var basemapBar = document.getElementById('basemaps');
  basemapBar.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-base]');
    if (!b) return;
    var name = b.getAttribute('data-base');
    if (!bases[name] || name === currentBase) return;
    map.removeLayer(bases[currentBase]);
    bases[name].addTo(map);
    currentBase = name;
    mapEl.classList.toggle('base-dark', name === 'dark');
    Array.prototype.forEach.call(basemapBar.querySelectorAll('button'), function (x) {
      var on = x === b;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  });
  // Keep map clicks on the tool bar from reaching the map.
  var tools = document.getElementById('map-tools');
  L.DomEvent.disableClickPropagation(tools);
  L.DomEvent.disableScrollPropagation(tools);

  function fitVisible(visible) {
    var bounds = visible.map(function (p) { return [p.lat, p.lng]; });
    if (bounds.length) map.fitBounds(bounds, {padding: [40, 40], maxZoom: 6});
    else map.setView(US_CENTER, 4);
  }

  var toolMsg = document.getElementById('tool-msg');
  var toolMsgTimer = null;
  function showToolMsg(text) {
    toolMsg.textContent = text;
    toolMsg.hidden = false;
    clearTimeout(toolMsgTimer);
    toolMsgTimer = setTimeout(function () { toolMsg.hidden = true; }, 6000);
  }

  var meMarker = null;
  var wrap = document.getElementById('map-wrap');
  var fsBtn = document.getElementById('fullscreen');
  function isFullscreen() { return document.fullscreenElement === wrap || wrap.classList.contains('fs-fallback'); }
  function syncFs() {
    var on = isFullscreen();
    fsBtn.classList.toggle('on', on);
    fsBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    setTimeout(function () { map.invalidateSize(); }, 150);
  }
  fsBtn.addEventListener('click', function () {
    if (isFullscreen()) {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
      wrap.classList.remove('fs-fallback');
      syncFs();
    } else if (wrap.requestFullscreen) {
      wrap.requestFullscreen().then(syncFs, function () { wrap.classList.add('fs-fallback'); syncFs(); });
    } else {
      wrap.classList.add('fs-fallback');
      syncFs();
    }
  });
  document.addEventListener('fullscreenchange', syncFs);

  // ---- Modal ---------------------------------------------------------------
  var modal = document.getElementById('modal');
  var modalBody = document.getElementById('modal-body');
  function openModal(html) { modalBody.innerHTML = html; modal.hidden = false; }
  function closeModal() { modal.hidden = true; }
  document.getElementById('modal-close').addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      closeModal();
      if (wrap.classList.contains('fs-fallback')) { wrap.classList.remove('fs-fallback'); syncFs(); }
    }
  });

  var account = {authenticated: false, email: null, pro_active: false, plan: null, has_billing_account: false};
  function setQuota(n) {
    if (account.pro_active) {
      document.getElementById('quota').textContent = 'Pro · unlimited checks';
      return;
    }
    if (typeof n !== 'number') return;
    remaining = n;
    document.getElementById('quota').textContent = n + ' free check' + (n === 1 ? '' : 's') + ' left';
  }

  function photoFile(p) {
    var tone = info(p.status).tone;
    return tone === 'green' ? 'demo-verified-clear.jpg' : tone === 'yellow' ? 'demo-questionable-scan.jpg' : 'demo-verified-alert.jpg';
  }

  function popupHtml(p) {
    return '<div class="popup-card"><div class="popup-photo"><img src="' + ASSETS + photoFile(p) + '" alt="DEMO photo, fictional preview" width="320" height="180"><span class="popup-demo">DEMO</span></div>' +
      '<div class="popup-address">' + esc(addressOf(p)) + demoTag(p) + '</div>' +
      '<div class="popup-coords">' + esc(coordsOf(p)) + '</div>' +
      '<div style="margin:6px 0">' + badge(p.status) + '</div>' +
      '<p style="margin:10px 0 0"><button class="primary" data-unlock="' + esc(p.id) + '">View Safety Report</button></p></div>';
  }

  function matches(p) {
    if (toneFilter && info(p.status).tone !== toneFilter) return false;
    return true;
  }
  var STATE_NAMES = {AL:'Alabama',AK:'Alaska',AZ:'Arizona',AR:'Arkansas',CA:'California',CO:'Colorado',CT:'Connecticut',DE:'Delaware',FL:'Florida',GA:'Georgia',HI:'Hawaii',ID:'Idaho',IL:'Illinois',IN:'Indiana',IA:'Iowa',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',ME:'Maine',MD:'Maryland',MA:'Massachusetts',MI:'Michigan',MN:'Minnesota',MS:'Mississippi',MO:'Missouri',MT:'Montana',NE:'Nebraska',NV:'Nevada',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',NY:'New York',NC:'North Carolina',ND:'North Dakota',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',RI:'Rhode Island',SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TX:'Texas',UT:'Utah',VT:'Vermont',VA:'Virginia',WA:'Washington',WV:'West Virginia',WI:'Wisconsin',WY:'Wyoming'};
  function searchText(p) {
    var addr = addressOf(p);
    var m = /, ([A-Z]{2}) \d{5}$/.exec(addr);
    var stateName = m && STATE_NAMES[m[1]] ? STATE_NAMES[m[1]] : '';
    return (addr + ' ' + (p.label || '') + ' ' + (p.area || '') + ' ' + stateName + ' ' + info(p.status).label).toLowerCase();
  }
  function searchHit(p, q) {
    var text = searchText(p);
    if (/^[a-z]{2}$/.test(q)) {
      // Two-letter queries are state codes: match the ", ST 12345" ending, not letters inside words like "uninhabited".
      return new RegExp(', ' + q + ' \\d{5}').test(addressOf(p).toLowerCase());
    }
    return text.indexOf(q) !== -1;
  }

  function render() {
    layer.clearLayers();
    markers = {};
    var visible = pins.filter(matches);
    visible.forEach(function (p) {
      var tone = info(p.status).tone;
      // 44x44 invisible touch target around a sleek 14px dot so a single thumb tap on iPhone opens the pin.
      var icon = L.divIcon({
        className: 'pin-hit',
        html: '<span class="pin-dot pin-' + tone + '"></span>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
        popupAnchor: [0, -12]
      });
      var m = L.marker([p.lat, p.lng], {icon: icon, keyboard: true, title: addressOf(p), riseOnHover: true});
      m.bindPopup(popupHtml(p));
      m.addTo(layer);
      markers[p.id] = m;
    });
  }

  // ---- Detail view ---------------------------------------------------------
  function summaryCount(p, cats) {
    var total = 0;
    (p.report_summary || []).forEach(function (r) { if (cats.indexOf(r.category) !== -1) total += Number(r.count) || 0; });
    return total;
  }

  function checkCards(p) {
    var st = info(p.status);
    var guests = Number(p.distinct_reporter_count) || 0;
    var guestText = 'Flagged by ' + guests + ' guest' + (guests === 1 ? '' : 's');
    function card(title, flaggedCount, kind) {
      var text, tone;
      if (p.status === 'unverified' || guests === 0) { text = 'No anomalies reported'; tone = 'green'; }
      else if (flaggedCount === 0) { text = 'Nothing reported'; tone = 'green'; }
      else if (p.status === 'verified_alert') { text = guestText; tone = 'red'; }
      else if (p.status === 'under_review') { text = 'Under review'; tone = 'yellow'; }
      else if (p.status === 'disputed') { text = 'Disputed by host'; tone = 'yellow'; }
      else { text = 'Community noted'; tone = 'yellow'; }
      return '<div class="check ' + tone + '"><div class="c-title">' + esc(title) + '</div><div class="c-status">' + esc(text) + '</div></div>';
    }
    return '<div class="checks">' +
      card('Network / Wi-Fi', summaryCount(p, ['suspicious_device_observed', 'suspected_recording_device'])) +
      card('Bluetooth / Signals', summaryCount(p, ['suspected_recording_device', 'suspicious_device_observed'])) +
      card('Lens / Physical Check', summaryCount(p, ['suspected_hidden_camera', 'other_safety_concern'])) +
      '</div>';
  }

  function previewCard(p) {
    var tone = info(p.status).tone;
    return '<figure class="preview">' +
      '<img src="' + ASSETS + photoFile(p) + '" alt="DEMO PHOTO · Fictional preview" width="1280" height="720">' +
      '<figcaption>DEMO PHOTO · Fictional preview</figcaption></figure>';
  }

  function nextSteps(tone) {
    if (tone === 'red') return ['Do a careful visual sweep of the room, including vents, smoke detectors, chargers and decor.', 'Use the Safeteed lens check and signal scan in the app before you unpack.'];
    if (tone === 'yellow') return ['Take a few minutes to look around the room and check for unfamiliar devices.', 'Run a quick Safeteed signal and lens check when you arrive.'];
    return ['A quick look around is still a good habit whenever you arrive somewhere new.', 'Use the Safeteed scanner for extra peace of mind.'];
  }

  function detailHtml(d) {
    var p = d.property;
    var st = info(p.status);
    var reported = (p.report_summary || []).map(function (r) {
      return '<li>' + esc(CATEGORY[r.category] || 'Other safety concern') + ': ' + Number(r.count) + ' report' + (Number(r.count) === 1 ? '' : 's') + '</li>';
    }).join('');
    if (!reported) reported = '<li>No active community reports.</li>';
    var disputes = p.dispute || {open: 0, upheld: 0, dismissed: 0};
    return '<div class="detail">' +
      '<div class="verdict ' + st.tone + '"><div class="v-kicker">' + esc(TONE_HEAD[st.tone]) + '</div>' +
      '<h3 id="modal-title">' + esc(st.label) + '</h3><p>' + esc(st.takeaway) + '</p></div>' +
      '<h2 class="detail-address">' + esc(addressOf(p)) + demoTag(p) + '</h2>' +
      '<div class="detail-coords">Coordinates: ' + esc(coordsOf(p)) + '</div>' +
      previewCard(p) +
      checkCards(p) +
      '<h4>What was reported</h4><ul class="reported">' + reported +
      '<li>' + (Number(p.distinct_reporter_count) || 0) + ' distinct guest reporter' + (Number(p.distinct_reporter_count) === 1 ? '' : 's') + ' · ' + (Number(p.evidence_count) || 0) + ' evidence item' + (Number(p.evidence_count) === 1 ? '' : 's') + '</li>' +
      '<li>Host disputes: ' + (disputes.open || 0) + ' open, ' + (disputes.upheld || 0) + ' upheld, ' + (disputes.dismissed || 0) + ' dismissed</li>' +
      '<li>Last updated ' + fmtDate(p.updated_at) + '</li></ul>' +
      '<h4>Recommended next step</h4><div class="next-step"><ul>' + nextSteps(st.tone).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>' +
      '<p class="honest">Community reports are informational and never replace an in-room scan. ' + esc(PLAIN_DISCLAIMER) + '</p>' +
      '<p class="muted">' + (d.pro_active ? 'Safeteed Pro · unlimited property checks.' : Number(d.free_lookups_remaining) + ' of ' + Number(d.free_lookup_limit) + ' free lookups remaining.') + '</p>' +
      '</div>';
  }

  function paywallHtml(b) {
    return '<div class="paywall"><h3 id="modal-title">Unlock Unlimited Safeteed Property Checks</h3>' +
      '<p class="lead">' + esc(b.message || "You've used your 3 free property lookups. Upgrade to Safeteed Pro for unlimited property checks.") + '</p>' +
      '<ul class="benefits">' +
      '<li>Unlimited nationwide property safety lookups before you book</li>' +
      '<li>Full inspection evidence &amp; dispute timeline</li>' +
      '<li>Red / Yellow / Green verified community alerts</li>' +
      '<li>Included with the Safeteed Pro mobile scanner</li>' +
      '</ul>' +
      '<div class="price-card" role="radiogroup" aria-label="Choose a Safeteed Pro plan">' +
      '<button type="button" class="price" role="radio" aria-checked="false" data-plan="monthly"><div class="amt">$4.99</div><div class="per">per month</div></button>' +
      '<button type="button" class="price best selected" role="radio" aria-checked="true" data-plan="yearly"><div class="amt">$29.99</div><div class="per">per year</div><span class="save">Save 50%</span></button>' +
      '</div>' +
      '<div class="cta"><button class="primary" type="button" id="upgrade-btn" data-plan="yearly">Upgrade to Safeteed Pro</button></div>' +
      '<p class="note" id="checkout-note">Choose monthly or yearly, then continue to secure checkout.</p>' +
      '<p class="signin-link"><button type="button" class="linkish" id="paywall-signin">Already a Pro member? Sign in</button></p></div>';
  }

  function unlock(id) {
    fetch(API + '/properties/' + encodeURIComponent(id) + '/detail', {credentials: 'same-origin'})
      .then(function (res) { return res.json().then(function (b) { return {status: res.status, body: b}; }); })
      .then(function (r) {
        if (r.status === 200) { setQuota(r.body.free_lookups_remaining); openModal(detailHtml(r.body)); }
        else if (r.status === 402) { setQuota(0); openModal(paywallHtml(r.body)); }
        else openModal('<p>Could not load details (' + r.status + ').</p>');
      })
      .catch(function () { openModal('<p>Could not load details. Please try again.</p>'); });
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var u = t && t.closest ? t.closest('[data-unlock]') : null;
    if (u) { unlock(u.getAttribute('data-unlock')); return; }
  });

  var filters = document.getElementById('filters');
  filters.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tone]');
    if (!b) return;
    toneFilter = b.getAttribute('data-tone');
    Array.prototype.forEach.call(filters.querySelectorAll('button'), function (x) {
      var on = x === b;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    render();
  });

  // ---- Search autocomplete (dropdown only while typing) --------------------
  var searchInput = document.getElementById('search');
  var suggestions = document.getElementById('suggestions');
  var activeIdx = -1;
  function hideSuggestions() {
    suggestions.hidden = true;
    suggestions.innerHTML = '';
    searchInput.setAttribute('aria-expanded', 'false');
    activeIdx = -1;
  }
  function showSuggestions() {
    var q = searchInput.value.trim().toLowerCase();
    if (!q) { hideSuggestions(); return; }
    var hits = pins.filter(function (p) { return searchHit(p, q); }).slice(0, 6);
    activeIdx = -1;
    suggestions.innerHTML = hits.length ? hits.map(function (p) {
      return '<li role="option" data-pick="' + esc(p.id) + '"><i class="dot dot-' + info(p.status).tone + '"></i><span class="s-addr">' +
        esc(addressOf(p)) + demoTag(p) + '</span>' + badge(p.status) + '</li>';
    }).join('') : '<li class="none">No matching places.</li>';
    suggestions.hidden = false;
    searchInput.setAttribute('aria-expanded', 'true');
  }
  function focusPin(id) {
    var p = null;
    pins.forEach(function (x) { if (x.id === id) p = x; });
    if (!p) return;
    if (toneFilter && info(p.status).tone !== toneFilter) {
      toneFilter = '';
      Array.prototype.forEach.call(filters.querySelectorAll('button'), function (x) {
        var on = x.getAttribute('data-tone') === '';
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      render();
    }
    var m = markers[id];
    userMovedMap = true;
    hideSuggestions();
    searchInput.value = addressOf(p);
    searchInput.blur();
    map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 10), {duration: 1.1});
    if (m) setTimeout(function () { m.openPopup(); }, 1150);
  }
  searchInput.addEventListener('input', showSuggestions);
  searchInput.addEventListener('focus', function () { if (searchInput.value.trim()) showSuggestions(); });
  searchInput.addEventListener('keydown', function (e) {
    if (suggestions.hidden) return;
    var items = suggestions.querySelectorAll('li[data-pick]');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      activeIdx = e.key === 'ArrowDown' ? (activeIdx + 1) % items.length : (activeIdx - 1 + items.length) % items.length;
      Array.prototype.forEach.call(items, function (li, i) { li.classList.toggle('active', i === activeIdx); });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var pick = items[activeIdx >= 0 ? activeIdx : 0];
      if (pick) focusPin(pick.getAttribute('data-pick'));
    } else if (e.key === 'Escape') {
      hideSuggestions();
    }
  });
  suggestions.addEventListener('mousedown', function (e) { e.preventDefault(); });
  suggestions.addEventListener('click', function (e) {
    var li = e.target.closest('li[data-pick]');
    if (li) focusPin(li.getAttribute('data-pick'));
  });
  document.addEventListener('click', function (e) {
    if (!e.target.closest('.search-wrap')) hideSuggestions();
  });

  // ---- Location: approximate IP/region first; GPS only if already granted or tapped ----
  map.on('dragstart', function () { userMovedMap = true; });
  var wrapEl = document.getElementById('map-wrap');
  wrapEl.addEventListener('wheel', function () { userMovedMap = true; }, {passive: true});

  function showMe(ll) {
    if (meMarker) map.removeLayer(meMarker);
    meMarker = L.marker(ll, {icon: L.divIcon({className: 'me-dot', iconSize: [14, 14]}), keyboard: false, title: 'Your location'}).addTo(map);
  }

  var geoDone = false;
  var geoTimer = setTimeout(function () { geoDone = true; }, 1500);
  fetch(API + '/geo', {credentials: 'same-origin'})
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (g) {
      clearTimeout(geoTimer);
      if (geoDone) return;
      geoDone = true;
      if (!g || typeof g.lat !== 'number' || typeof g.lng !== 'number') return;
      if (userMovedMap || gpsUsed) return;
      map.flyTo([g.lat, g.lng], 7, {duration: 1.2});
    })
    .catch(function () { geoDone = true; });

  function locateExact(interactive) {
    if (!navigator.geolocation) { if (interactive) showToolMsg('Location is not available in this browser.'); return; }
    var btn = document.getElementById('near-me');
    if (interactive) { btn.classList.add('busy'); showToolMsg('Finding your location...'); }
    navigator.geolocation.getCurrentPosition(function (pos) {
      btn.classList.remove('busy');
      var ll = [pos.coords.latitude, pos.coords.longitude];
      gpsUsed = true;
      userMovedMap = true;
      showMe(ll);
      map.flyTo(ll, 10, {duration: 1.4});
      toolMsg.hidden = true;
    }, function (err) {
      btn.classList.remove('busy');
      if (!interactive) return;
      showToolMsg(err && err.code === 1
        ? 'Location permission was denied. You can still search by city, state, or ZIP.'
        : 'Could not get your location right now. You can still search by city, state, or ZIP.');
    }, {enableHighAccuracy: interactive, timeout: 10000, maximumAge: 60000});
  }
  document.getElementById('near-me').addEventListener('click', function () { locateExact(true); });
  if (navigator.permissions && navigator.permissions.query) {
    navigator.permissions.query({name: 'geolocation'}).then(function (st) {
      if (st && st.state === 'granted') locateExact(false);
    }).catch(function () {});
  }


  // ---- Safeteed Pro account: passwordless email sign-in + checkout ----------
  var selectedPlan = 'yearly';
  function renderAccountChip() {
    var btn = document.getElementById('account-btn');
    if (!btn) return;
    if (account.pro_active) btn.textContent = 'Pro · Manage';
    else if (account.authenticated) btn.textContent = 'Account';
    else btn.textContent = 'Sign in';
    if (account.pro_active) setQuota(null);
  }
  function refreshAccount() {
    return fetch(API + '/auth/me', {credentials: 'same-origin'})
      .then(function (r) { return r.json(); })
      .then(function (d) {
        account = {
          authenticated: !!d.authenticated,
          email: d.email || null,
          pro_active: !!d.pro_active,
          plan: d.plan || null,
          has_billing_account: !!d.has_billing_account
        };
        renderAccountChip();
        return account;
      })
      .catch(function () { return account; });
  }
  function signInHtml(step, email, message) {
    if (account.authenticated && step !== 'force') {
      return '<div class="signin"><h3 id="modal-title">' + (account.pro_active ? 'Safeteed Pro' : 'Your Safeteed account') + '</h3>' +
        '<p class="lead">Signed in as ' + esc(account.email || '') + '.</p>' +
        (account.pro_active ? '<p class="note">Pro is active' + (account.plan ? ' · ' + esc(account.plan) + ' plan' : '') + '.</p>' : '<p class="note">This account does not have an active Pro plan yet.</p>') +
        (account.pro_active && account.has_billing_account ? '<div class="cta"><button type="button" class="primary" id="portal-btn">Manage billing</button></div>' : '') +
        '<p class="signin-link"><button type="button" class="linkish" id="signout-btn">Sign out</button></p>' +
        '<p class="note" id="account-msg" role="status">' + esc(message || '') + '</p></div>';
    }
    if (step === 'code') {
      return '<div class="signin"><h3 id="modal-title">Enter your code</h3>' +
        '<p class="lead">We sent a 6-digit code to ' + esc(email || '') + '. It expires in 15 minutes.</p>' +
        '<form id="code-form"><label class="sr-only" for="signin-code">6-digit code</label>' +
        '<input id="signin-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="123456">' +
        '<button class="primary" type="submit">Sign in</button></form>' +
        '<p class="note" id="account-msg" role="status">' + esc(message || '') + '</p>' +
        '<p class="signin-link"><button type="button" class="linkish" id="signin-restart">Use a different email</button></p></div>';
    }
    return '<div class="signin"><h3 id="modal-title">Sign in to Safeteed</h3>' +
      '<p class="lead">Enter your email and we will send a 6-digit code. No password needed.</p>' +
      '<form id="email-form"><label class="sr-only" for="signin-email">Email</label>' +
      '<input id="signin-email" type="email" autocomplete="email" placeholder="you@example.com" value="' + esc(email || '') + '">' +
      '<button class="primary" type="submit">Email me a code</button></form>' +
      '<p class="note" id="account-msg" role="status">' + esc(message || '') + '</p></div>';
  }
  function openSignIn(message) {
    openModal(signInHtml(account.authenticated ? 'account' : 'email', account.email, message || ''));
  }
  function postJson(path, body) {
    return fetch(API + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(body || {})
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (b) { return {status: res.status, body: b}; });
    });
  }
  document.getElementById('account-btn').addEventListener('click', function () { openSignIn(''); });
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var planBtn = t.closest('[data-plan]');
    if (planBtn && planBtn.classList.contains('price')) {
      selectedPlan = planBtn.getAttribute('data-plan') === 'monthly' ? 'monthly' : 'yearly';
      Array.prototype.forEach.call(document.querySelectorAll('.price-card .price'), function (b) {
        var on = b === planBtn;
        b.classList.toggle('selected', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      var up = document.getElementById('upgrade-btn');
      if (up) up.setAttribute('data-plan', selectedPlan);
      return;
    }
    if (t.closest('#upgrade-btn')) {
      var btn = t.closest('#upgrade-btn');
      var plan = btn.getAttribute('data-plan') === 'monthly' ? 'monthly' : selectedPlan;
      var note = document.getElementById('checkout-note');
      btn.disabled = true;
      postJson('/billing/checkout', {plan: plan, email: account.email || undefined}).then(function (r) {
        btn.disabled = false;
        if (r.status === 200 && r.body.url) { window.location.href = r.body.url; return; }
        if (note) note.textContent = 'Safeteed Pro checkout opens shortly.';
      }).catch(function () {
        btn.disabled = false;
        if (note) note.textContent = 'Safeteed Pro checkout opens shortly.';
      });
      return;
    }
    if (t.closest('#paywall-signin')) { openSignIn(''); return; }
    if (t.closest('#signin-restart')) { openModal(signInHtml('email', '', '')); return; }
    if (t.closest('#signout-btn')) {
      postJson('/auth/logout', {}).then(function () {
        account = {authenticated: false, email: null, pro_active: false, plan: null, has_billing_account: false};
        renderAccountChip();
        setQuota(remaining);
        openModal(signInHtml('email', '', 'You are signed out.'));
      });
      return;
    }
    if (t.closest('#portal-btn')) {
      postJson('/billing/portal', {}).then(function (r) {
        if (r.status === 200 && r.body.url) { window.location.href = r.body.url; return; }
        var msg = document.getElementById('account-msg');
        if (msg) msg.textContent = 'Billing management opens shortly.';
      });
    }
  });
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || !form.id) return;
    if (form.id === 'email-form') {
      e.preventDefault();
      var email = (document.getElementById('signin-email').value || '').trim();
      var msg = document.getElementById('account-msg');
      postJson('/auth/request-code', {email: email}).then(function (r) {
        if (r.status === 200 && r.body.ok) {
          var notice = r.body.delivery === 'unconfigured' ? 'Email delivery is not connected yet, so the code cannot be sent. Please try again later.' : '';
          openModal(signInHtml('code', email, notice));
          var input = document.getElementById('signin-code');
          if (input) input.focus();
          formEmail = email;
        } else if (msg) {
          msg.textContent = (r.body && r.body.message) || 'Enter a valid email address.';
        }
      }).catch(function () { if (msg) msg.textContent = 'Could not send a code. Please try again.'; });
    }
    if (form.id === 'code-form') {
      e.preventDefault();
      var code = (document.getElementById('signin-code').value || '').trim();
      var msg2 = document.getElementById('account-msg');
      postJson('/auth/verify-code', {email: formEmail, code: code}).then(function (r) {
        if (r.status === 200 && r.body.authenticated) {
          refreshAccount().then(function () {
            openSignIn(account.pro_active ? 'You are signed in. Safeteed Pro is active.' : 'You are signed in.');
          });
        } else if (msg2) {
          msg2.textContent = (r.body && r.body.message) || 'That code is not valid.';
        }
      }).catch(function () { if (msg2) msg2.textContent = 'Could not verify the code. Please try again.'; });
    }
  });
  var formEmail = '';
  refreshAccount().then(function () {
    var params = new URLSearchParams(location.search);
    if (params.get('upgraded') === '1') {
      openModal('<div class="signin"><h3 id="modal-title">Welcome to Safeteed Pro</h3><p class="lead">Your upgrade is being confirmed. If Pro is not active yet, sign in with the email you used at checkout.</p><p class="signin-link"><button type="button" class="linkish" id="paywall-signin">Sign in</button></p></div>');
    } else if (params.get('canceled') === '1') {
      showToolMsg('Checkout was canceled. You can keep browsing the map for free.');
    }
  });

  fetch(API + '/properties', {credentials: 'same-origin'})
    .then(function (r) { return r.json(); })
    .then(function (d) {
      pins = d.properties || [];
      if (d.demo_present) document.getElementById('demo-note').hidden = false;
      render();
      setTimeout(function () { map.invalidateSize(); }, 100);
    })
    .catch(function () { showToolMsg('Could not load properties. Please refresh.'); });
})();
