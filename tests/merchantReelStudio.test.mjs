import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReelBrand,
  validateReelPost,
  validateReelProject
} from '../lib/merchantReelStudio.mjs';

const assetId = '95fb90b6-9cd4-4f4a-9b57-3bf809d2dc36';
const projectId = 'a4d3e61b-6462-40f8-814d-5b2c7d4cae32';

test('reel projects accept supported timeline clips and reject invalid asset references', () => {
  assert.equal(validateReelProject({
    aspectRatio: '9:16',
    clips: [{
      assetId,
      duration: 3,
      filter: 'warm',
      transition: 'fade',
      motion: 'zoom-in',
      speed: 1.5,
      brightness: 1.1,
      contrast: 0.9,
      saturation: 1.2,
      caption: 'Tonight only'
    }],
    caption: 'Tonight at the bar',
    soundtrackAssetId: null
  }).ok, true);
  assert.equal(validateReelProject({
    aspectRatio: '3:2',
    clips: [{ assetId: 'invalid', duration: 0 }]
  }).ok, false);
});

test('reel clip editing rejects unsupported effects and out-of-range settings', () => {
  const project = { aspectRatio: '9:16', clips: [{ assetId, duration: 3 }] };
  assert.equal(validateReelProject({
    ...project,
    clips: [{ ...project.clips[0], motion: 'teleport' }]
  }).ok, false);
  assert.equal(validateReelProject({
    ...project,
    clips: [{ ...project.clips[0], speed: 3 }]
  }).ok, false);
  assert.equal(validateReelProject({
    ...project,
    clips: [{ ...project.clips[0], brightness: -1 }]
  }).ok, false);
});

test('publishing entries require supported platforms and a saved project', () => {
  const post = {
    projectId,
    title: 'Weekend drinks',
    caption: 'Book a table',
    hashtags: '#nairobi #nightlife',
    platforms: ['instagram', 'youtube'],
    scheduledAt: null
  };
  assert.equal(validateReelPost(post).ok, true);
  assert.equal(validateReelPost({ ...post, platforms: ['fakebook'] }).ok, false);
});

test('brand settings require safe shop URLs and valid watermark settings', () => {
  const base = {
    brandName: 'The Bar',
    accentColor: '#aabbcc',
    watermarkPosition: 'top-right',
    endCard: 'Order now',
    defaultHashtags: '#nairobi',
    shopUrl: 'https://example.com'
  };
  assert.equal(normalizeReelBrand(base).ok, true);
  assert.equal(normalizeReelBrand({ ...base, shopUrl: 'javascript:alert(1)' }).ok, false);
  assert.equal(normalizeReelBrand({ ...base, logoAssetId: assetId }).ok, true);
  assert.equal(normalizeReelBrand({ ...base, logoAssetId: 'not-an-asset' }).ok, false);
});
