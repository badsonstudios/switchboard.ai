// The one thing given to the page's window in clip-probe.cjs: it runs in its own
// world, before any script of the page, and hands the page nothing.
const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
for (const type of ['copy', 'cut']) window.addEventListener(type, stop, true);
