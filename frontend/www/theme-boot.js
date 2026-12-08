// 同步主題啟動腳本：於首屏繪製前立即寫入 data-theme 與 theme-color，徹底消除深色模式白閃（FOUC）
// 嚴格遵守 CSP（script-src 'self'，無任何 inline script）
(function () {
  var STORAGE_KEY = 'appThemeConfig:v1';
  var VALID = { sage: '#F6F4EE', clay: '#F9F3EC', mist: '#F1F5F5', night: '#171B19' };
  var LIGHT = { sage: true, clay: true, mist: true };
  var active = 'sage';

  try {
    var raw = window.localStorage && window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      var preset = parsed && VALID[parsed.preset] ? parsed.preset : 'sage';
      if (parsed && parsed.followSystem) {
        var prefersDark =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-color-scheme: dark)').matches;
        var lastLight = parsed.lastLightPreset && LIGHT[parsed.lastLightPreset]
          ? parsed.lastLightPreset
          : (LIGHT[preset] ? preset : 'sage');
        active = prefersDark ? 'night' : lastLight;
      } else {
        active = preset;
      }
    }
  } catch (_) {
    active = 'sage';
  }

  document.documentElement.dataset.theme = active;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', VALID[active] || VALID.sage);
  }
})();
