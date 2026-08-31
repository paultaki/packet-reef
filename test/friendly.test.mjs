import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyName } from '../lib/friendly.mjs';

test('maps known helpers to plain names', () => {
  assert.equal(friendlyName('com.apple.WebKit.Networking'), 'Safari');
  assert.equal(friendlyName('mDNSResponder'), 'Apple device discovery');
  assert.equal(friendlyName('com.docker.backend'), 'Docker');
  assert.equal(friendlyName('Spotify Helper'), 'Spotify');
});

test('separates certificate checks from iCloud sync', () => {
  assert.equal(friendlyName('cloudd'), 'iCloud');
  assert.equal(friendlyName('trustd'), 'Apple certificate checks');
});

test('distinguishes the Claude CLI from the Claude desktop app', () => {
  assert.equal(friendlyName('claude'), 'Claude Code');
  assert.equal(friendlyName('/opt/homebrew/bin/claude'), 'Claude Code');
  assert.equal(friendlyName('Claude'), 'Claude');
  assert.equal(friendlyName('Claude Helper (Renderer)'), 'Claude');
});

test('passes unknown names through unchanged', () => {
  assert.equal(friendlyName('mysteryd'), 'mysteryd');
});

test('strips noisy suffixes as a fallback', () => {
  assert.equal(friendlyName('Slack Helper (Renderer)'), 'Slack');
});
