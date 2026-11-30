// Thumbnails: a screenshot of a page, cropped to the tile's 16:10 and kept small.
export async function shrinkShot(dataUrl) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const width = 640;
  const height = Math.round(width * 10 / 16);
  const canvas = new OffscreenCanvas(width, height);
  // Crop to the top 16:10 of the page, scaled to the tile size.
  const srcH = Math.min(bitmap.height, Math.round(bitmap.width * 10 / 16));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, bitmap.width, srcH, 0, 0, width, height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(bin)}`;
}

// activeTab lets the toolbar button screenshot the visible tab; shrink it so storage stays small.
export async function captureTab(tab) {
  return shrinkShot(await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 }));
}
