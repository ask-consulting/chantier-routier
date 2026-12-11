/**
 * The browser saves a blob under a name: through a link made and clicked. The
 * address is let go one tick later — some browsers start the download only
 * after the click returns, and would find it gone. Nothing is kept: no copy in
 * a cache, no address left open.
 */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
