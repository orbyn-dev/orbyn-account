/**
 * Triggers a browser file download for text already in memory. Nothing is sent anywhere.
 */
export async function saveFile(name: string, mime: string, contents: string): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([contents], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}
