// Copies the message for someone's AI, the second way where a browser refuses the first. If both fail, the message is selected, so they can copy it themselves.
for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
  const from = document.getElementById(b.dataset.copy); let ok = true;
  try { await navigator.clipboard.writeText(from.textContent); } catch { getSelection().selectAllChildren(from); ok = document.execCommand("copy"); }
  b.parentElement.querySelector("[role=status]").textContent = `${ok ? "Copied. Now" : "The message is selected. Copy it, then"} paste it in a new chat with your AI.`;
});
