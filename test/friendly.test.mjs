import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyName } from '../lib/friendly.mjs';

test('maps known helpers to plain names', () => {
  assert.equal(friendlyName('com.apple.WebKit.Networking'), 'Safari');
  assert.equal(friendlyName('mDNSResponder'), 'Apple device discovery');
  assert.equal(friendlyName('com.docker.backend'), 'Docker');
  assert.equal(friendlyName('Spotify Helper'), 'Spotify');
});

test('passes unknown names through unchanged', () => {
  assert.equal(friendlyName('mysteryd'), 'mysteryd');
});

test('strips noisy suffixes as a fallback', () => {
  assert.equal(friendlyName('Slack Helper (Renderer)'), 'Slack');
});
