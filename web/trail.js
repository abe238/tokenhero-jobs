// Draws the line of a job as far as the reader has scrolled. Without this script, or with less motion asked for, it is simply all there.
(() => {
  const ribs = [...document.querySelectorAll(".rib")]; if (!ribs.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const draw = () => { const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 4, tip = innerHeight * 0.72; for (const r of ribs) { const b = r.getBoundingClientRect(), h = end ? 1e5 : tip - b.top; r.style.clipPath = h > b.height + 20 ? "" : `inset(0 -4rem calc(100% - ${Math.max(0, h)}px) -4rem)`; } };
  addEventListener("scroll", draw, { passive: true }); addEventListener("resize", draw); addEventListener("toggle", draw, true); draw();
})();
