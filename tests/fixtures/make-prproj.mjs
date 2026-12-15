// spec: FEATURES §6.2, PLAN §4.4 (tiny gzipped XML .prproj test fixture generator)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pako from 'pako';

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const DEFAULT_PRPROJ_SEQUENCES = [
  { sequenceId: 'seq-uid-001', sequenceName: 'Main Edit 16:9' },
  { sequenceId: 'seq-uid-002', sequenceName: 'Reels Cut 9:16 & Social' },
  { sequenceId: 'seq-uid-003', sequenceName: 'Intro — Polski' },
];

export function makePrprojXml(sequences = DEFAULT_PRPROJ_SEQUENCES) {
  const seqXml = sequences
    .map(
      (s, idx) =>
        `  <Sequence ObjectID="${100 + idx}" ObjectUID="${escapeXml(s.sequenceId)}" ClassID="1111">\n` +
        `    <Name>${escapeXml(s.sequenceName)}</Name>\n` +
        `    <TrackGroups>\n` +
        `      <TrackGroup><Name>Video Track Group</Name></TrackGroup>\n` +
        `    </TrackGroups>\n` +
        `  </Sequence>`,
    )
    .join('\n');

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<PremiereData Version="3">\n` +
    `  <Project ObjectID="1"><Name>SampleProject</Name></Project>\n` +
    `${seqXml}\n` +
    `</PremiereData>\n`
  );
}

export function makePrprojBytes(sequences = DEFAULT_PRPROJ_SEQUENCES) {
  return pako.gzip(makePrprojXml(sequences));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const here = dirname(fileURLToPath(import.meta.url));
  const outPath = process.argv[2] ? resolve(process.argv[2]) : join(here, 'prproj', 'sample.prproj');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, makePrprojBytes());
  console.log(`Wrote ${outPath}`);
}
