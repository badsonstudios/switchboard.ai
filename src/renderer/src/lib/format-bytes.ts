// Bytes as a human says them, and the ONLY formatter for it. Moved out of
// `DocumentViewer` (#1655) when the diff's "too large to show here" notice became
// its second caller, so the diff does not import the whole viewer for one
// function. #1744 folded the composer's own copy into it: two formatters for one
// job said the same file was "412.0 MB" in a chip and "412 MB" in a notice.

/** Bytes as a human says them. Two significant places is enough for a header. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
