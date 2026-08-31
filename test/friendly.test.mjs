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

test('resolves truncated nettop names against the full canonical name', () => {
  // nettop truncates process names to ~15-20 chars — these are what it
  // actually emits for the untruncated names above.
  assert.equal(friendlyName('com.apple.WebKi'), 'Safari');
  assert.equal(friendlyName('Google Chrome H'), 'Google Chrome');
  assert.equal(friendlyName('Superhuman Help'), 'Superhuman');
});

test('leaves a recognizable app name alone when there is no helper noise', () => {
  assert.equal(friendlyName('Wispr Flow'), 'Wispr Flow');
});

test('does not guess on a short prefix shared by multiple rule targets', () => {
  // "Microsoft" (9 chars), "Microsoft " (10 chars), and "Microsoft Out"
  // (13 chars) are all below the 15-char confidence floor — must stay
  // passthrough rather than picking one arbitrarily. "Microsoft Outlo"
  // (15 chars) meets the floor and resolves to 'Outlook'.
  assert.equal(friendlyName('Microsoft'), 'Microsoft');
  assert.equal(friendlyName('Microsoft '), 'Microsoft ');
  assert.equal(friendlyName('Microsoft Out'), 'Microsoft Out');
  assert.equal(friendlyName('Microsoft Outlo'), 'Outlook');
});

test('maps recognizable desktop apps to their plain names', () => {
  assert.equal(friendlyName('Microsoft Outlook'), 'Outlook');
  assert.equal(friendlyName('MSTeams'), 'Teams');
  assert.equal(friendlyName('Microsoft Teams WebView Helper (Renderer)'), 'Teams');
  assert.equal(friendlyName('Microsoft Word'), 'Word');
  assert.equal(friendlyName('Microsoft Excel'), 'Excel');
  assert.equal(friendlyName('Microsoft PowerPoint'), 'PowerPoint');
  assert.equal(friendlyName('Grok Bot'), 'Grok');
  assert.equal(friendlyName('Grok Bot Helper (Renderer)'), 'Grok');
  assert.equal(friendlyName('ChatGPT'), 'ChatGPT');
  assert.equal(friendlyName('Codex (Service)'), 'Codex');
  assert.equal(friendlyName('Codex (Renderer)'), 'Codex');
  assert.equal(friendlyName('Discord Helper (Renderer)'), 'Discord');
});

test('maps system daemons for sharing, messages, and Siri', () => {
  assert.equal(friendlyName('rapportd'), 'Apple device sharing');
  assert.equal(friendlyName('sharingd'), 'Apple device sharing');
  assert.equal(friendlyName('identityservicesd'), 'Apple messages sync');
  assert.equal(friendlyName('assistantd'), 'Siri');
});
