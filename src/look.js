// Curated low-noise mesh wallpapers and one-click Appearance presets. Pure data & helpers so Node tests can verify them.

export const DEFAULT_CARD_OPACITY = 85;

export const MESH_BACKGROUNDS = {
  'mesh/dawn': {
    labelKey: 'bgMeshDawn',
    tone: 'light',
    color: '#f3eef8',
    image: 'radial-gradient(75% 65% at 12% 10%, #c7d2fe 0%, transparent 62%), radial-gradient(68% 60% at 88% 14%, #fbcfe8 0%, transparent 60%), radial-gradient(78% 70% at 52% 96%, #fde68a 0%, transparent 64%), linear-gradient(155deg, #eef2ff, #fdf2f8 52%, #fef9c3)',
  },
  'mesh/mist': {
    labelKey: 'bgMeshMist',
    tone: 'light',
    color: '#eaf1f6',
    image: 'radial-gradient(75% 65% at 15% 12%, #bae6fd 0%, transparent 60%), radial-gradient(68% 60% at 86% 18%, #a7f3d0 0%, transparent 58%), radial-gradient(80% 70% at 50% 95%, #e2e8f0 0%, transparent 65%), linear-gradient(160deg, #f0f9ff, #ecfdf5 55%, #f1f5f9)',
  },
  'mesh/dusk': {
    labelKey: 'bgMeshDusk',
    tone: 'dark',
    color: '#0f1224',
    image: 'radial-gradient(75% 62% at 14% 12%, rgb(99 102 241 / .48) 0%, transparent 62%), radial-gradient(66% 58% at 88% 16%, rgb(217 70 239 / .30) 0%, transparent 58%), radial-gradient(80% 68% at 52% 96%, rgb(20 184 166 / .32) 0%, transparent 64%), linear-gradient(160deg, #0b0e1c, #151936 55%, #0c1622)',
  },
  'mesh/midnight': {
    labelKey: 'bgMeshMidnight',
    tone: 'dark',
    color: '#090c14',
    image: 'radial-gradient(72% 60% at 18% 14%, rgb(37 99 235 / .34) 0%, transparent 60%), radial-gradient(62% 55% at 85% 22%, rgb(14 165 233 / .24) 0%, transparent 58%), radial-gradient(78% 65% at 50% 98%, rgb(16 185 129 / .22) 0%, transparent 64%), linear-gradient(165deg, #07090f, #0f172a 55%, #090d16)',
  },
};

export const isMeshBackground = (bg) => typeof bg === 'string' && Object.hasOwn(MESH_BACKGROUNDS, bg);
export const meshBackground = (bg) => (isMeshBackground(bg) ? MESH_BACKGROUNDS[bg] : null);

export const LOOK_PRESETS = [
  {
    id: 'frosted',
    labelKey: 'presetFrosted',
    settings: {
      layout: 'grid',
      dialStyle: 'icon',
      columns: 7,
      size: 100,
      gap: 20,
      radius: 22,
      text: 13,
      titles: true,
      bgDim: 15,
      bgBlur: 0,
      cardOpacity: 85,
      theme: '',
      background: 'photos/lake.webp',
    },
  },
  {
    id: 'glass',
    labelKey: 'presetGlass',
    settings: {
      layout: 'grid',
      dialStyle: 'card',
      columns: 6,
      size: 100,
      gap: 18,
      radius: 16,
      text: 13,
      titles: true,
      bgDim: 10,
      bgBlur: 0,
      cardOpacity: 82,
      theme: '',
      background: 'mesh/dawn',
    },
  },
  {
    id: 'night',
    labelKey: 'presetNight',
    settings: {
      layout: 'grid',
      dialStyle: 'icon',
      columns: 7,
      size: 100,
      gap: 20,
      radius: 20,
      text: 13,
      titles: true,
      bgDim: 25,
      bgBlur: 6,
      cardOpacity: 80,
      theme: 'dark',
      background: 'mesh/dusk',
    },
  },
  {
    id: 'board',
    labelKey: 'presetBoard',
    settings: {
      layout: 'board',
      dialStyle: 'card',
      columns: 6,
      size: 100,
      gap: 18,
      radius: 16,
      text: 13,
      titles: true,
      bgDim: 10,
      bgBlur: 0,
      cardOpacity: 84,
      theme: '',
      background: 'mesh/mist',
    },
  },
];

export function presetById(id) {
  return LOOK_PRESETS.find((preset) => preset.id === id) || null;
}

export function applyPreset(settings, id) {
  const preset = presetById(id);
  if (!preset || !settings) return null;
  Object.assign(settings, preset.settings);
  return preset;
}

export function activePreset(settings) {
  if (!settings) return '';
  const current = {
    layout: settings.layout || 'grid',
    dialStyle: settings.dialStyle === 'icon' ? 'icon' : 'card',
    columns: settings.columns ?? 6,
    size: settings.size ?? 100,
    gap: settings.gap ?? 18,
    radius: settings.radius ?? 16,
    text: settings.text ?? 13,
    titles: settings.titles !== false,
    bgDim: settings.bgDim ?? 0,
    bgBlur: settings.bgBlur ?? 0,
    cardOpacity: settings.cardOpacity ?? DEFAULT_CARD_OPACITY,
    theme: settings.theme || '',
    background: settings.background ?? '',
  };
  for (const preset of LOOK_PRESETS) {
    const match = Object.entries(preset.settings).every(([key, value]) => current[key] === value);
    if (match) return preset.id;
  }
  return '';
}
