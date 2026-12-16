// Puts on the theme, the font and the background picked in Settings before newtab.js has read them (it keeps this copy current),
// so a new tab doesn't show the default ones first. An uploaded picture is too big to copy, so it still comes a moment later.
try {
  const paint = JSON.parse(localStorage.getItem('paint'));
  if (paint?.homeView === 'workspace') document.body.dataset.homeView = 'workspace';
  if (paint?.homeView !== 'workspace') {
    const lift = Number(localStorage.getItem('lift')); // newtab.js balance(): the classic page sits a bit lower at once
    if (Number.isFinite(lift) && lift >= 0) document.documentElement.style.setProperty('--lift', `${lift}px`);
  }
  const root = document.documentElement;
  if (paint?.theme) root.dataset.theme = paint.theme;
  if (paint?.font) root.style.setProperty('--font', `"${paint.font}"`);
  if (Number.isInteger(paint?.bgDim)) root.style.setProperty('--bg-dim', `${paint.bgDim}%`);
  if (Number.isInteger(paint?.bgBlur)) {
    root.style.setProperty('--bg-blur', `${paint.bgBlur}px`);
    root.style.setProperty('--bg-scale', paint.bgBlur ? '1.06' : '1');
  }
  const cardOpacity = Number.isInteger(paint?.cardOpacity) ? paint.cardOpacity : 85;
  root.style.setProperty('--card-alpha', String(cardOpacity / 100));
  document.body.classList.toggle('cards-translucent', cardOpacity < 100);
  if (paint?.dialStyle === 'icon') document.body.dataset.dialStyle = 'icon';
  if (paint?.bgKind) document.body.dataset.bgKind = paint.bgKind;
  const layer = paint?.bgLayer || (paint && 'image' in paint ? { color: paint.color, image: paint.image, tone: paint.tone } : null);
  if (layer) {
    root.style.setProperty('--paint-color', layer.color || 'transparent');
    const img = (layer.image || 'none').replace(/photos\/(sea|fog|sunset|forest|dunes|aurora|stars)\.webp/g, 'photos/$1-s.webp');
    root.style.setProperty('--paint-image', img);
    document.body.dataset.tone = layer.tone || '';
  }
} catch {}
