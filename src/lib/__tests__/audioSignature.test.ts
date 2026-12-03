/**
 * Tests for src/lib/audioSignature.ts: real format detection from the first
 * bytes, and rejection of files whose content does not match their extension.
 * Run: npx jest src/lib/__tests__/audioSignature.test.ts
 */
import { detectAudioFormat, fileExtension, matchesExtension } from '../audioSignature';

const ascii = (text: string, pad = 12) => {
  const bytes = new Uint8Array(Math.max(pad, text.length));
  bytes.set(new TextEncoder().encode(text));
  return bytes;
};

const SAMPLES = {
  mp3Id3: ascii('ID3\u0004'),
  mp3Frame: new Uint8Array([0xff, 0xfb, 0x90, 0x64]), // MPEG-1 Layer III
  wav: ascii('RIFF$\u0000\u0000\u0000WAVE'),
  flac: ascii('fLaC'),
  m4a: ascii('\u0000\u0000\u0000 ftypM4A '),
  adts: new Uint8Array([0xff, 0xf1, 0x50, 0x80]), // MPEG-4 AAC ADTS
  ogg: ascii('OggS'),
};

describe('detectAudioFormat', () => {
  it.each([
    ['ID3-tagged MP3', SAMPLES.mp3Id3, 'mp3'],
    ['MPEG frame-sync MP3', SAMPLES.mp3Frame, 'mp3'],
    ['WAV (RIFF/WAVE)', SAMPLES.wav, 'wav'],
    ['FLAC', SAMPLES.flac, 'flac'],
    ['M4A (ftyp box)', SAMPLES.m4a, 'm4a'],
    ['ADTS AAC', SAMPLES.adts, 'aac'],
    ['OGG', SAMPLES.ogg, 'ogg'],
  ])('detects %s', (_label, bytes, format) => {
    expect(detectAudioFormat(bytes)).toBe(format);
  });

  it.each([
    ['plain text', ascii('hello world!')],
    ['a Windows executable', ascii('MZ\u0090\u0000')],
    ['a PNG image', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['RIFF that is not WAVE (AVI video)', ascii('RIFF\u0000\u0000\u0000\u0000AVI ')],
    ['an empty file', new Uint8Array(0)],
    ['a single 0xFF byte', new Uint8Array([0xff])],
    ['a reserved MPEG version', new Uint8Array([0xff, 0xea, 0x90, 0x64])],
  ])('returns null for %s', (_label, bytes) => {
    expect(detectAudioFormat(bytes)).toBeNull();
  });
});

describe('matchesExtension', () => {
  it.each([
    ['song.mp3', SAMPLES.mp3Id3],
    ['song.MP3', SAMPLES.mp3Frame],
    ['song.wav', SAMPLES.wav],
    ['song.flac', SAMPLES.flac],
    ['song.m4a', SAMPLES.m4a],
    ['song.aac', SAMPLES.adts],
    ['song.aac', SAMPLES.m4a], // MP4-wrapped AAC is allowed for .aac
    ['song.ogg', SAMPLES.ogg],
  ])('accepts %s with matching content', (name, bytes) => {
    expect(matchesExtension(name, bytes)).toBe(true);
  });

  it.each([
    ['text renamed to .mp3', 'evil.mp3', ascii('#!/bin/sh rm')],
    ['a WAV renamed to .mp3', 'song.mp3', SAMPLES.wav],
    ['an MP3 renamed to .flac', 'song.flac', SAMPLES.mp3Id3],
    ['valid audio with an unsupported extension', 'song.txt', SAMPLES.mp3Id3],
    ['an Object.prototype key as extension', 'song.constructor', SAMPLES.mp3Id3],
    ['no extension', 'song', SAMPLES.mp3Id3],
  ])('rejects %s', (_label, name, bytes) => {
    expect(matchesExtension(name, bytes)).toBe(false);
  });
});

describe('fileExtension', () => {
  it.each([
    ['a.MP3', 'mp3'],
    ['a.b.wav', 'wav'],
    ['.mp3', ''],
    ['noext', ''],
  ])('%s -> "%s"', (name, ext) => {
    expect(fileExtension(name)).toBe(ext);
  });
});
