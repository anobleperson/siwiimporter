// Triggers a browser file download from in-memory text. DOM-only.

/**
 * @param {string} text
 * @param {string} filename
 * @param {string} [type] MIME type, CSV by default.
 */
export function triggerDownload(text, filename, type = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
