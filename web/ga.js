// Visit counting (Google Analytics). Nothing loads before the visitor says yes. Only on the live site, and nobody is asked
// when the browser sends Global Privacy Control or Do Not Track, or is driven by automation: that is a no.
(() => {
  if (!/(^|\.)tokenhero\.org$|^abe238\.github\.io$/.test(location.hostname)) return;
  if (navigator.webdriver || navigator.globalPrivacyControl || navigator.doNotTrack === "1") return;
  const KEY = "tokenhero-visits"; // "yes" or "no", the same name as on tokenhero.org
  // On tokenhero.org and names below it a cookie carries the answer, so it is asked once. A browser keeps github.io's answer apart.
  const own = /(^|\.)tokenhero\.org$/.test(location.hostname);
  const read = () => { const c = document.cookie.match(new RegExp(`(?:^|; )${KEY}=(yes|no)`)); if (c) return c[1]; try { return localStorage.getItem(KEY); } catch { return null; } };
  const keep = (v) => { try { localStorage.setItem(KEY, v); } catch {} if (own) document.cookie = `${KEY}=${v}; domain=tokenhero.org; path=/; max-age=15552000; secure; samesite=lax`; };
  const load = () => {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
    gtag("js", new Date());
    gtag("config", "G-YEX8G2Z3RL", { allow_google_signals: false, allow_ad_personalization_signals: false });
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=G-YEX8G2Z3RL";
    document.head.appendChild(s);
    document.addEventListener("click", (e) => { const a = e.target.closest("a"); if (a) gtag("event", "trail_link", { link_url: a.href }); });
  };
  const forget = () => { for (const c of document.cookie.split("; ")) { const n = c.split("=")[0]; if (/^_ga/.test(n)) for (const d of ["", `; domain=${location.hostname}`, "; domain=tokenhero.org"]) document.cookie = `${n}=; max-age=0; path=/${d}`; } };
  let was = read();
  const ask = () => {
    if (document.querySelector(".visits")) return;
    const bar = document.createElement("section"); bar.className = "visits"; bar.setAttribute("aria-label", "Counting visits");
    bar.innerHTML = '<p>May we count this visit with Google Analytics? It shows us which pages help. Everything works either way.</p><p><button type="button" value="no">No</button> <button type="button" value="yes">Yes</button></p>';
    bar.addEventListener("click", (e) => { const v = e.target.closest("button")?.value; if (!v) return; keep(v); bar.remove(); if (v === "yes" && was !== "yes") load(); if (v === "no") { forget(); if (was === "yes") location.reload(); } was = v; });
    document.body.append(bar);
  };
  if (was === "yes") load(); else if (was !== "no") ask();
  const again = document.querySelector("[data-visits]"); if (again) { again.hidden = false; again.addEventListener("click", ask); }
})();
