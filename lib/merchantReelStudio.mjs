const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ASPECT_RATIOS = new Set(['9:16', '1:1', '16:9']);
const FILTERS = new Set(['none', 'warm', 'cool', 'mono', 'vivid', 'fade']);
const TRANSITIONS = new Set(['cut', 'fade', 'dissolve', 'slide', 'zoom', 'wipe']);
const MOTIONS = new Set(['none', 'zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pulse']);
const PLATFORMS = new Set(['instagram', 'youtube', 'facebook']);
const MAX_PROJECT_BYTES = 192 * 1024;
const MAX_CLIPS = 60;

const isBoundedText = (value, max) => typeof value === 'string' && value.trim().length <= max;

export function validateReelProject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'A valid reel project is required.' };
  }
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    return { ok: false, error: 'The reel project contains unsupported data.' };
  }
  if (new TextEncoder().encode(encoded).byteLength > MAX_PROJECT_BYTES) {
    return { ok: false, error: 'The reel project is too large to save.' };
  }
  if (!ASPECT_RATIOS.has(value.aspectRatio)) {
    return { ok: false, error: 'Choose a supported reel aspect ratio.' };
  }
  if (!Array.isArray(value.clips) || value.clips.length > MAX_CLIPS) {
    return { ok: false, error: `A reel can contain at most ${MAX_CLIPS} clips.` };
  }
  for (const clip of value.clips) {
    if (!clip || typeof clip !== 'object' || !UUID.test(clip.assetId || '')) {
      return { ok: false, error: 'Every clip must reference a valid catalog asset.' };
    }
    if (typeof clip.duration !== 'number' || !Number.isFinite(clip.duration)
      || clip.duration < 0.5 || clip.duration > 30) {
      return { ok: false, error: 'Clip durations must be between 0.5 and 30 seconds.' };
    }
    if (clip.trimStart !== undefined && (typeof clip.trimStart !== 'number'
      || !Number.isFinite(clip.trimStart) || clip.trimStart < 0 || clip.trimStart > 3600)) {
      return { ok: false, error: 'Clip start offsets must be between 0 and 3,600 seconds.' };
    }
    if (clip.filter !== undefined && !FILTERS.has(clip.filter)) {
      return { ok: false, error: 'A clip uses an unsupported filter.' };
    }
    if (clip.transition !== undefined && !TRANSITIONS.has(clip.transition)) {
      return { ok: false, error: 'A clip uses an unsupported transition.' };
    }
    if (clip.caption !== undefined && !isBoundedText(clip.caption, 240)) {
      return { ok: false, error: 'Clip captions must be 240 characters or fewer.' };
    }
    if (clip.motion !== undefined && !MOTIONS.has(clip.motion)) {
      return { ok: false, error: 'A clip uses an unsupported motion effect.' };
    }
    if (clip.speed !== undefined && (typeof clip.speed !== 'number'
      || !Number.isFinite(clip.speed) || clip.speed < 0.5 || clip.speed > 2)) {
      return { ok: false, error: 'Video speed must be between 0.5× and 2×.' };
    }
    for (const setting of ['brightness', 'contrast', 'saturation']) {
      if (clip[setting] !== undefined && (typeof clip[setting] !== 'number'
        || !Number.isFinite(clip[setting]) || clip[setting] < 0 || clip[setting] > 2)) {
        return { ok: false, error: `Clip ${setting} must be between 0 and 2.` };
      }
    }
  }
  if (!isBoundedText(value.caption ?? '', 2000)) {
    return { ok: false, error: 'The reel caption must be 2,000 characters or fewer.' };
  }
  if (value.soundtrackAssetId !== null && value.soundtrackAssetId !== undefined
    && !UUID.test(value.soundtrackAssetId)) {
    return { ok: false, error: 'Choose a valid soundtrack from the media catalog.' };
  }
  if (value.soundtrackVolume !== undefined && (typeof value.soundtrackVolume !== 'number'
    || !Number.isFinite(value.soundtrackVolume) || value.soundtrackVolume < 0 || value.soundtrackVolume > 1)) {
    return { ok: false, error: 'Soundtrack volume must be between 0 and 1.' };
  }
  if (value.renderedAssetId !== null && value.renderedAssetId !== undefined
    && !UUID.test(value.renderedAssetId)) {
    return { ok: false, error: 'Rendered video must reference a valid media asset.' };
  }
  return { ok: true, value };
}

export function validateReelPost(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'A valid publishing entry is required.' };
  }
  if (!UUID.test(input.projectId || '')) {
    return { ok: false, error: 'Choose a saved reel project.' };
  }
  if (typeof input.title !== 'string' || input.title.trim().length < 2 || input.title.trim().length > 160) {
    return { ok: false, error: 'Post titles must be between 2 and 160 characters.' };
  }
  if (!isBoundedText(input.caption ?? '', 2200) || !isBoundedText(input.hashtags ?? '', 500)) {
    return { ok: false, error: 'Caption or hashtags are too long.' };
  }
  if (!Array.isArray(input.platforms) || input.platforms.length < 1 || input.platforms.length > 3
    || input.platforms.some(platform => !PLATFORMS.has(platform))
    || new Set(input.platforms).size !== input.platforms.length) {
    return { ok: false, error: 'Select one or more supported publishing platforms.' };
  }
  if (input.scheduledAt !== null && input.scheduledAt !== undefined) {
    const time = Date.parse(input.scheduledAt);
    if (!Number.isFinite(time) || time < Date.now() - 60_000 || time > Date.now() + 366 * 24 * 60 * 60 * 1000) {
      return { ok: false, error: 'Choose a valid schedule time within the next year.' };
    }
  }
  return { ok: true };
}

export function normalizeReelBrand(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Brand settings are required.' };
  }
  const brandName = typeof input.brandName === 'string' ? input.brandName.trim() : '';
  const accentColor = typeof input.accentColor === 'string' ? input.accentColor.trim() : '';
  const watermarkPosition = typeof input.watermarkPosition === 'string' ? input.watermarkPosition : '';
  const endCard = typeof input.endCard === 'string' ? input.endCard.trim() : '';
  const defaultHashtags = typeof input.defaultHashtags === 'string' ? input.defaultHashtags.trim() : '';
  const shopUrl = typeof input.shopUrl === 'string' ? input.shopUrl.trim() : '';
  const logoAssetId = input.logoAssetId ?? null;
  if (brandName.length > 120 || endCard.length > 180 || defaultHashtags.length > 500) {
    return { ok: false, error: 'Brand text exceeds the supported length.' };
  }
  if (!/^#[\da-f]{6}$/i.test(accentColor)) {
    return { ok: false, error: 'Choose a valid six-digit brand colour.' };
  }
  if (!['top-left', 'top-right', 'bottom-left', 'bottom-right', 'off'].includes(watermarkPosition)) {
    return { ok: false, error: 'Choose a supported watermark position.' };
  }
  if (logoAssetId !== null && (typeof logoAssetId !== 'string' || !UUID.test(logoAssetId))) {
    return { ok: false, error: 'Choose a valid logo from the media catalog.' };
  }
  if (shopUrl) {
    try {
      const parsed = new URL(shopUrl);
      if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
        return { ok: false, error: 'The shop link must use HTTPS.' };
      }
      if (parsed.username || parsed.password) return { ok: false, error: 'The shop link cannot contain credentials.' };
    } catch {
      return { ok: false, error: 'Enter a valid shop URL.' };
    }
  }
  return {
    ok: true,
    value: { brandName, accentColor, watermarkPosition, endCard, defaultHashtags, shopUrl, logoAssetId }
  };
}
