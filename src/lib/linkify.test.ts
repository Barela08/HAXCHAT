import assert from 'node:assert/strict';
import test from 'node:test';
import { extractHaxchatInvites, parseLinkSegments } from './linkify.ts';

test('parseLinkSegments converts http, https, www, and bare domains into safe links', () => {
  const segs = parseLinkSegments(
    'Visit https://example.com/a(b), www.google.com! and github.com/Barela08.',
    'https://haxchat.nileshbarela.site',
  );
  const links = segs.filter((s) => s.type === 'link');
  assert.equal(links.length, 3);
  assert.equal(links[0].value, 'https://example.com/a(b)');
  assert.equal(links[0].href, 'https://example.com/a(b)');
  assert.equal(links[1].value, 'www.google.com');
  assert.equal(links[1].href, 'https://www.google.com/');
  assert.equal(links[2].value, 'github.com/Barela08');
  assert.equal(links[2].href, 'https://github.com/Barela08');
});

test('parseLinkSegments does not link @handles, filenames, or javascript URIs', () => {
  const segs = parseLinkSegments(
    'Check @rahul video.mp4 javascript:alert(1) data:text/html,hi',
    'https://haxchat.nileshbarela.site',
  );
  const links = segs.filter((s) => s.type === 'link');
  assert.equal(links.length, 0);
});

test('parseLinkSegments recognizes HAXCHAT internal URLs and invite links', () => {
  const text =
    'Join https://haxchat.nileshbarela.site/app/communities/grp_abc123?code=ABCD1234 or https://haxchat.vercel.app/join/ZXCV5678';
  const segs = parseLinkSegments(text, 'https://haxchat.nileshbarela.site');
  const links = segs.filter((s) => s.type === 'link');
  assert.equal(links.length, 2);
  assert.equal(links[0].internalPath, '/app/communities/grp_abc123?code=ABCD1234');
  assert.equal(links[0].invite?.communityId, 'grp_abc123');
  assert.equal(links[0].invite?.inviteCode, 'ABCD1234');
  assert.equal(links[1].internalPath, '/join/ZXCV5678');
  assert.equal(links[1].invite?.inviteCode, 'ZXCV5678');

  const invites = extractHaxchatInvites(text, 'https://haxchat.nileshbarela.site');
  assert.equal(invites.length, 2);
});
