#!/usr/bin/env node
// Fails when a file that draws a screen the public pages show has changed since its picture was taken. Each picture
// has a `.json` beside it (written by `pnpm --filter @builtiz/e2e captures`) with the hash of its sources at the time
// and the hash of the picture written; the list is apps/web/lib/site-captures.json. Needs no git history: it compares
// what is in the tree.
import { existsSync, readFileSync } from 'node:fs';
import { fileHash, sourcesHash, withCaptureSources } from './capture-hash.mjs';

const { sharedSources, captures: entries } = JSON.parse(readFileSync('apps/web/lib/site-captures.json', 'utf8'));
const captures = withCaptureSources(entries);
// These are all of the public app screens offered in a desktop, tablet and phone version.
const responsiveScreens = ['calendar-week', 'workspace-empty', 'workspace-active', 'editor-first', 'editor-draft', 'editor-delivery'];
const sizes = [
  { suffix: '', width: 1280, height: 850 },
  { suffix: '-tablet', width: 768, height: 1024 },
  { suffix: '-phone', width: 390, height: 844 },
];
const expectedViewports = new Map(responsiveScreens.flatMap(screen => sizes.map(({ suffix, width, height }) => [
  screen + suffix, { width, height },
])));

function sameViewport(actual, expected) {
  return actual?.width === expected.width && actual?.height === expected.height;
}

/** Read the encoded dimensions of a still WebP written by the capture job's canvas. */
function webpDimensions(buffer) {
  if (buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buffer.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8L' && buffer[20] === 0x2f) {
    const size = buffer.readUInt32LE(21);
    return { width: (size & 0x3fff) + 1, height: ((size >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ' && buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) {
    return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

let problems = 0;
const fail = (message) => {
  console.error(`error    ${message}`);
  problems += 1;
};
const ids = new Set();
const files = new Set();
for (const capture of captures) {
  if (ids.has(capture.id)) fail(`Duplicate picture id "${capture.id}".`);
  if (files.has(capture.file)) fail(`Duplicate picture file "${capture.file}".`);
  ids.add(capture.id);
  files.add(capture.file);
}
for (const [id, expected] of expectedViewports) {
  const capture = captures.find(one => one.id === id);
  if (!capture) fail(`Missing responsive picture "${id}".`);
  else if (!sameViewport(capture.viewport, expected)) fail(`"${id}" must declare its ${expected.width}×${expected.height} viewport in site-captures.json.`);
}
for (const capture of captures) {
  const sidecar = `${capture.file}.json`;
  if (!existsSync(capture.file) || !existsSync(sidecar)) {
    fail(`${capture.file}: the picture "${capture.id}" or its .json is missing. Run: pnpm --filter @builtiz/e2e captures`);
    continue;
  }
  let now;
  try {
    now = sourcesHash(capture, sharedSources);
  } catch (error) {
    fail(error.message);
    continue;
  }
  const taken = JSON.parse(readFileSync(sidecar, 'utf8'));
  if (taken.sources !== now) fail(`the files that draw "${capture.id}" changed since its picture was taken. Run: pnpm --filter @builtiz/e2e captures, then commit ${capture.file} and its .json`);
  // A responsive screen must describe the viewport it was taken at. A desktop crop cannot pass the
  // check just by updating hashes. The capture job uses deviceScaleFactor 2 for every image.
  const expected = expectedViewports.get(capture.id) ?? capture.viewport;
  if (expected) {
    if (!sameViewport(taken.viewport, expected)) fail(`"${capture.id}" was not recorded at ${expected.width}×${expected.height}. Retake the picture at its own viewport.`);
    const pixels = webpDimensions(readFileSync(capture.file));
    const fullSize = { width: expected.width * 2, height: expected.height * 2 };
    if (!sameViewport(pixels, fullSize)) fail(`"${capture.id}" must be a full-viewport ${fullSize.width}×${fullSize.height} WebP. Retake the picture without cropping.`);
  }
  // The picture itself is the one the capture job wrote with this .json: a picture swapped or edited by hand, or a .json
  // copied without its picture, fails too.
  if (taken.webp !== fileHash(capture.file)) fail(`${capture.file} is not the picture its .json was written for. Run: pnpm --filter @builtiz/e2e captures, then commit ${capture.file} and its .json`);
}
console.log(`check-captures: ${problems} ${problems === 1 ? 'error' : 'errors'}, ${captures.length} pictures.`);
process.exit(problems > 0 ? 1 : 0);
