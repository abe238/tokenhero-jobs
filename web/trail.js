// Copies the message for someone's AI, the second way where a browser refuses the first. If both fail, the message is selected, so they can copy it themselves.
for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
  const from = document.getElementById(b.dataset.copy); let ok = true;
  try { await navigator.clipboard.writeText(from.textContent); } catch { getSelection().selectAllChildren(from); ok = document.execCommand("copy"); }
  b.parentElement.querySelector("[role=status]").textContent = `${ok ? "Copied. Now" : "The message is selected. Copy it, then"} paste it in a new chat with your AI.`;
});
// Draws the line of a job as far as the reader has scrolled. Without this script, or with less motion asked for, it is simply all there.
(() => {
  const ribs = [...document.querySelectorAll(".rib")]; if (!ribs.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const draw = () => { const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 4, tip = innerHeight * 0.72; for (const r of ribs) { const b = r.getBoundingClientRect(), h = end ? 1e5 : tip - b.top; r.style.clipPath = h > b.height + 20 ? "" : `inset(0 -4rem calc(100% - ${Math.max(0, h)}px) -4rem)`; } };
  addEventListener("scroll", draw, { passive: true }); addEventListener("resize", draw); addEventListener("toggle", draw, true); draw();
})();
