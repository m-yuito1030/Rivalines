/** On phones the tables scroll sideways. A table is recognised by its headings, so another tab's table starts at the left */
function tablesOf(root: ParentNode): Map<string, Element> {
  const found = new Map<string, Element>();
  root.querySelectorAll('table').forEach((t, i) => {
    const heads = [...t.querySelectorAll('th')].map((h) => h.textContent).join('|');
    const key = heads || `#${i}`;
    found.set(found.has(key) ? `${key}#${i}` : key, t);
  });
  return found;
}

/** Run a redraw that may replace the tables inside root, and put each table back where it was scrolled to */
export function keepScroll(root: ParentNode, redraw: () => void): void {
  const before = [...tablesOf(root)].filter(([, t]) => t.scrollLeft > 0).map(([key, t]) => ({ key, t, left: t.scrollLeft }));
  redraw();
  if (!before.length) return;
  const after = tablesOf(root);
  for (const { key, t, left } of before) {
    const now = after.get(key);
    if (now && now !== t) now.scrollLeft = left;
  }
}
