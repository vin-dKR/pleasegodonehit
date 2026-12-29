// One answer to "should things hold still?". The device decides until the visitor
// does: waking the crew sets data-moves on <html>, and that choice wins.
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
export const calm = () => reduced.matches && !document.documentElement.hasAttribute("data-moves");
