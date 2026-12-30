// Visit counting (Google Analytics). Only on the live site, and not at all when the browser sends
// Global Privacy Control or Do Not Track, or is driven by automation.
(() => {
  if (!/(^|\.)tokenhero\.org$|^abe238\.github\.io$/.test(location.hostname)) return;
  if (navigator.webdriver || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  gtag("js", new Date());
  gtag("config", "G-YEX8G2Z3RL");
  const s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=G-YEX8G2Z3RL";
  document.head.appendChild(s);
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (a) gtag("event", "trail_link", { link_url: a.href });
  });
})();
