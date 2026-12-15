// spec: FEATURES §3.4, PLAN Phase 6
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const HERE = dirname(fileURLToPath(import.meta.url));

export function buildMogrtDefinition(opts = {}) {
  const {
    name = 'TX Sample Caption',
    includeActiveWord = true,
    includeText = true,
    includeOptional = true,
    glyphsVerified = true,
  } = opts;

  const clientControls = [];

  if (includeText) {
    clientControls.push({
      id: 'ctrl_tx_text',
      uiName: { strDB: [{ localeString: 'en_US', str: 'TX Text' }] },
      type: 1, // Source Text
      value: { strDB: [{ localeString: 'en_US', str: 'Sample caption text' }] },
    });
  }

  if (includeActiveWord) {
    clientControls.push({
      id: 'ctrl_tx_active_word',
      uiName: { strDB: [{ localeString: 'en_US', str: 'TX Active Word' }] },
      type: 2, // Slider
      min: -1,
      max: 99,
      value: -1,
    });
  }

  if (includeOptional) {
    clientControls.push(
      {
        id: 'ctrl_tx_word_count',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Word Count' }] },
        type: 2,
        value: 3,
      },
      {
        id: 'ctrl_tx_progress',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Progress' }] },
        type: 2,
        min: 0,
        max: 100,
        value: 0,
      },
      {
        id: 'ctrl_tx_text_color',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Text Color' }] },
        type: 4, // Color
        value: [1, 1, 1, 1],
      },
      {
        id: 'ctrl_tx_active_color',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Active Color' }] },
        type: 4,
        value: [0.96, 0.62, 0.04, 1],
      },
      {
        id: 'ctrl_tx_accent_color',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Accent Color' }] },
        type: 4,
        value: [0.13, 0.77, 0.37, 1],
      },
      {
        id: 'ctrl_tx_font_size',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Font Size' }] },
        type: 2,
        value: 68,
      },
      {
        id: 'ctrl_tx_position',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Position' }] },
        type: 5, // Point
        value: [0.5, 0.68],
      },
      {
        id: 'ctrl_tx_speed',
        uiName: { strDB: [{ localeString: 'en_US', str: 'TX Speed' }] },
        type: 2,
        value: 1,
      },
    );
  }

  return {
    capsuleName: name,
    authorApp: 'After Effects',
    textherMeta: {
      contractVersion: 1,
      glyphsVerified,
      testedGlyphs: 'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ',
    },
    clientControls,
  };
}

export async function createMogrtBuffer(opts = {}) {
  const zip = new JSZip();
  const def = buildMogrtDefinition(opts);
  zip.file('definition.json', JSON.stringify(def, null, 2));
  // Tiny 1x1 transparent PNG placeholder for thumb.png
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  );
  zip.file('thumb.png', tinyPng);
  return zip.generateAsync({ type: 'nodebuffer' });
}

export async function writeFixtureMogrts(outDir = HERE) {
  mkdirSync(outDir, { recursive: true });
  const validBuf = await createMogrtBuffer({
    name: 'TX Karaoke Fixture',
    includeActiveWord: true,
    includeText: true,
    includeOptional: true,
    glyphsVerified: true,
  });
  const invalidBuf = await createMogrtBuffer({
    name: 'TX Broken Fixture',
    includeActiveWord: false,
    includeText: true,
    includeOptional: false,
    glyphsVerified: false,
  });
  const validPath = resolve(outDir, 'sample-valid.mogrt');
  const invalidPath = resolve(outDir, 'sample-missing-active-word.mogrt');
  writeFileSync(validPath, validBuf);
  writeFileSync(invalidPath, invalidBuf);
  return { validPath, invalidPath };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  writeFixtureMogrts().then(({ validPath, invalidPath }) => {
    console.log(`Generated MOGRT fixtures:\n  - ${validPath}\n  - ${invalidPath}`);
  });
}
