(function(){
  if (window.__MH_SPONSORBLOCK_LOADED) { return; }
  window.__MH_SPONSORBLOCK_LOADED = true;

  // ── Toast helper (unchanged) ──────────────────────────────────────
  function showToast(title, subtitle) {
    try {
      var popupAction = {
        openPopupAction: {
          popupType: 'TOAST',
          popup: {
            overlayToastRenderer: {
              title: { simpleText: title },
              subtitle: { simpleText: subtitle }
            }
          }
        }
      };
      for (var key in window._yttv) {
        if (window._yttv[key] && window._yttv[key].instance && window._yttv[key].instance.resolveCommand) {
          window._yttv[key].instance.resolveCommand(popupAction);
          break;
        }
      }
    } catch(e) {}
  }

  // ── 1. JSON.parse monkey-patch (from TizenTube) ──────────────────
  // Intercept YouTube API responses and strip ad data before rendering.
  // Uses delete (not empty array) so downstream truthiness checks work.
  var origParse = JSON.parse;
  JSON.parse = function() {
    var r = origParse.apply(this, arguments);
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      if (r.adPlacements) { delete r.adPlacements; }
      if (r.playerAds)    { delete r.playerAds; }
      if (r.adSlots)      { delete r.adSlots; }
    }
    return r;
  };

  // Patch across all YouTube TV internal contexts (once, like TizenTube)
  window.JSON.parse = JSON.parse;
  try {
    for (var key in window._yttv) {
      if (window._yttv[key] && window._yttv[key].JSON && window._yttv[key].JSON.parse) {
        window._yttv[key].JSON.parse = JSON.parse;
      }
    }
  } catch(e) {}

  // ── 2. SponsorBlock — event-driven segment skipping ──────────────
  var sponsorSegments = [];
  var currentVideoId = null;
  var currentVideo = null;
  var skipTimeout = null;
  var skippedMap = {};  // UUID -> { count, firstSkipped, lastSkipped }

  // Experimental aspect controls for PS4/Cobalt. Kept separate from AdBlock/SponsorBlock.
  var mhAspectMode = 0;
  var mhAspectNames = ['Original', '16:9', '2.40:1', 'Panorámico'];
  var mhAspectRatios = [null, 16 / 9, 2.40, 2.20];
  var mhAspectPanel = null;
  var mhAspectButton = null;

  function mhApplyAspectMode(index, notify) {
    mhAspectMode = (index + mhAspectNames.length) % mhAspectNames.length;
    var video = document.querySelector('video');
    if (video) {
      if (mhAspectMode === 0) {
        ['transform','transform-origin','object-fit'].forEach(function(p) {
          video.style.removeProperty(p);
        });
      } else {
        var sourceRatio = (video.videoWidth && video.videoHeight) ? video.videoWidth / video.videoHeight : (16 / 9);
        var targetRatio = mhAspectRatios[mhAspectMode];
        // Zoom only enough to fill the selected frame; let the player viewport clip the excess.
        var zoom = Math.max(targetRatio / sourceRatio, sourceRatio / targetRatio);
        if (!isFinite(zoom) || zoom < 1) zoom = 1;
        video.style.setProperty('transform-origin', 'center center', 'important');
        video.style.setProperty('transform', 'scale(' + zoom.toFixed(4) + ')', 'important');
        video.style.setProperty('object-fit', 'cover', 'important');
      }
    }
    var status = document.getElementById('mh-aspect-status');
    if (status) status.textContent = 'Formato: ' + mhAspectNames[mhAspectMode];
    var buttons = document.querySelectorAll('#mh-aspect-panel button[data-mode]');
    for (var i = 0; i < buttons.length; i++) {
      var active = Number(buttons[i].getAttribute('data-mode')) === mhAspectMode;
      buttons[i].style.outline = active ? '3px solid #fff' : 'none';
      buttons[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (notify !== false) showToast('Formato de imagen', mhAspectNames[mhAspectMode]);
  }

  function mhCloseAspectPanel() {
    if (mhAspectPanel && mhAspectPanel.parentNode) mhAspectPanel.parentNode.removeChild(mhAspectPanel);
    mhAspectPanel = null;
    if (mhAspectButton) mhAspectButton.focus();
  }

  function mhOpenAspectPanel() {
    if (mhAspectPanel) { mhCloseAspectPanel(); return; }
    if (!document.body) return;
    var panel = document.createElement('div');
    panel.id = 'mh-aspect-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Formato de imagen');
    panel.style.cssText = 'position:fixed;right:28px;bottom:82px;z-index:2147483646;padding:18px 22px;background:rgba(15,15,15,.97);color:#fff;border:2px solid #fff;border-radius:10px;font:bold 20px Arial,sans-serif;min-width:300px;box-shadow:0 4px 24px #000;';
    var title = document.createElement('div');
    title.textContent = 'Formato de imagen';
    title.style.marginBottom = '12px';
    var status = document.createElement('div');
    status.id = 'mh-aspect-status';
    status.textContent = 'Formato: ' + mhAspectNames[mhAspectMode];
    status.style.marginBottom = '12px';
    panel.appendChild(title);
    panel.appendChild(status);
    for (var i = 0; i < mhAspectNames.length; i++) {
      (function(index) {
        var button = document.createElement('button');
        button.type = 'button';
        button.textContent = mhAspectNames[index];
        button.setAttribute('data-mode', String(index));
        button.setAttribute('aria-pressed', index === mhAspectMode ? 'true' : 'false');
        button.tabIndex = 0;
        button.style.cssText = 'display:block;width:100%;margin:6px 0;padding:10px 12px;background:#252525;color:#fff;border:1px solid #aaa;border-radius:5px;font:bold 18px Arial,sans-serif;text-align:left;';
        if (index === mhAspectMode) button.style.outline = '3px solid #fff';
        button.addEventListener('click', function() { mhApplyAspectMode(index); });
        panel.appendChild(button);
      })(i);
    }
    var hint = document.createElement('div');
    hint.textContent = '← / →: cambiar formato · X / Enter: elegir · O: cerrar';
    hint.style.cssText = 'margin-top:10px;font-size:14px;font-weight:normal;color:#ddd;';
    panel.appendChild(hint);
    document.body.appendChild(panel);
    mhAspectPanel = panel;
    var selected = panel.querySelector('button[data-mode="' + mhAspectMode + '"]');
    if (selected && selected.focus) selected.focus();
  }

  function mhEnsureAspectButton() {
    if (!document.body || document.getElementById('mh-aspect-open')) return;
    var button = document.createElement('button');
    button.id = 'mh-aspect-open';
    button.type = 'button';
    button.textContent = 'Formato ▸';
    button.setAttribute('aria-label', 'Abrir formato de imagen');
    button.tabIndex = 0;
    button.style.cssText = 'position:fixed;right:28px;bottom:28px;z-index:2147483645;padding:10px 16px;background:rgba(15,15,15,.92);color:#fff;border:2px solid #ddd;border-radius:8px;font:bold 18px Arial,sans-serif;';
    button.addEventListener('click', mhOpenAspectPanel);
    document.body.appendChild(button);
    mhAspectButton = button;
  }

  document.addEventListener('keydown', function(event) {
    if (!mhAspectPanel) return;
    var key = event.key || '';
    var code = event.keyCode || event.which || 0;
    if (key === 'ArrowLeft' || key === 'ArrowRight' || code === 37 || code === 39) {
      if (event.preventDefault) event.preventDefault();
      if (event.stopPropagation) event.stopPropagation();
      mhApplyAspectMode(mhAspectMode + ((key === 'ArrowLeft' || code === 37) ? -1 : 1));
      var active = document.querySelector('#mh-aspect-panel button[data-mode="' + mhAspectMode + '"]');
      if (active && active.focus) active.focus();
      return;
    }
    if (key === 'Escape' || key === 'Backspace' || key === 'o' || key === 'O' || code === 27 || code === 8 || code === 79) {
      if (event.preventDefault) event.preventDefault();
      if (event.stopPropagation) event.stopPropagation();
      mhCloseAspectPanel();
    }
  }, true);

  function getVideoId() {
    try {
      var match = window.location.hash.match(/[?&]v=([^&]+)/);
      return match ? match[1] : null;
    } catch(e) {
      return null;
    }
  }

  function loadSponsorBlock(videoId) {
    if (!videoId) return;
    var tryPort = function(port) {
      try {
        var xhr = new XMLHttpRequest();
        var url = 'http://127.0.0.1:' + port + '/' + encodeURIComponent(videoId);
        xhr.timeout = 2000;
        xhr.onload = function() {
          if (xhr.status === 200) {
            try {
              var data = origParse(xhr.responseText);
              if (Array.isArray(data) && data.length > 0) {
                sponsorSegments = data;
                showToast('SponsorBlock', data.length + ' segment(s) found');
                // Kick off event-driven skipping now that segments are loaded
                scheduleSkip();
              } else {
                sponsorSegments = [];
              }
            } catch(e) {}
          }
        };
        xhr.onerror = function() { if (port < 4050) tryPort(port + 1); };
        xhr.ontimeout = function() { if (port < 4050) tryPort(port + 1); };
        xhr.open('GET', url, true);
        xhr.send();
      } catch(e) {
        if (port < 4050) tryPort(port + 1);
      }
    };
    tryPort(4040);
  }

  // Event-driven skip scheduling (adapted from TizenTube)
  function scheduleSkip() {
    if (skipTimeout) {
      clearTimeout(skipTimeout);
      skipTimeout = null;
    }

    if (!currentVideo || currentVideo.paused || sponsorSegments.length === 0) return;

    var now = currentVideo.currentTime;

    // Find the next segment that hasn't been fully passed yet
    var nextSegments = [];
    for (var i = 0; i < sponsorSegments.length; i++) {
      var seg = sponsorSegments[i].segment;
      if (seg[0] > now - 0.3 && seg[1] > now - 0.3) {
        nextSegments.push(sponsorSegments[i]);
      }
    }
    nextSegments.sort(function(a, b) { return a.segment[0] - b.segment[0]; });

    if (nextSegments.length === 0) return;

    var segment = nextSegments[0];
    var start = segment.segment[0];
    var end = segment.segment[1];
    var delay = (start - now) * 1000;

    skipTimeout = setTimeout(function() {
      if (!currentVideo || currentVideo.paused) return;

      // Infinite-loop protection (from TizenTube): if we've skipped
      // the same segment multiple times within 1 second, stop.
      var uuid = segment.UUID || (segment.category + '_' + start + '_' + end);
      var prev = skippedMap[uuid];
      if (prev) {
        prev.count++;
        prev.lastSkipped = Date.now();
        if (prev.lastSkipped - prev.firstSkipped < 1000) {
          return; // likely an infinite skip loop, bail out
        }
      } else {
        skippedMap[uuid] = { count: 1, firstSkipped: Date.now(), lastSkipped: Date.now() };
      }

      var skipName = segment.category;
      showToast('Segment Skipped', skipName + ' (' + Math.floor(end - start) + 's)');

      // Avoid seeking to the very end of the video
      if (currentVideo.duration - end < 1) {
        currentVideo.currentTime = end - 1;
      } else {
        currentVideo.currentTime = end;
      }

      // Schedule the next segment
      scheduleSkip();
    }, Math.max(delay, 0));
  }

  function onScheduleSkip() {
    scheduleSkip();
  }

  // ── 3. Video attachment & cleanup ─────────────────────────────────
  function detachVideo() {
    if (currentVideo) {
      currentVideo.removeEventListener('play', onScheduleSkip);
      currentVideo.removeEventListener('pause', onScheduleSkip);
      currentVideo.removeEventListener('timeupdate', onScheduleSkip);
      currentVideo = null;
    }
    if (skipTimeout) {
      clearTimeout(skipTimeout);
      skipTimeout = null;
    }
  }

  function attachVideo() {
    detachVideo();
    mhEnsureAspectButton();
    var video = document.querySelector('video');
    if (!video) {
      setTimeout(attachVideo, 200);
      return;
    }
    currentVideo = video;
    mhApplyAspectMode(mhAspectMode, false);
    currentVideo.addEventListener('loadedmetadata', function() { mhApplyAspectMode(mhAspectMode, false); });
    currentVideo.addEventListener('play', onScheduleSkip);
    currentVideo.addEventListener('pause', onScheduleSkip);
    currentVideo.addEventListener('timeupdate', onScheduleSkip);
  }

  // ── 4. Video change detection via hashchange event ────────────────
  function onVideoChange() {
    var videoId = getVideoId();
    if (videoId && videoId !== currentVideoId) {
      currentVideoId = videoId;
      sponsorSegments = [];
      skippedMap = {};
      attachVideo();
      loadSponsorBlock(videoId);
    }
  }

  window.addEventListener('hashchange', onVideoChange, false);

  // Initial check
  onVideoChange();

  setTimeout(function() {
    showToast('Ad Block + SponsorBlock Enabled!', 'by earthonion');
  }, 2000);
})();
