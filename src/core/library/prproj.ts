// spec: FEATURES §6.2 (.prproj streaming inflate + sequence scan)
import pako from 'pako';
import { err, ok, type Result } from '../util/result';

export interface PrprojSequenceInfo {
  sequenceId: string;
  sequenceName: string;
}

const CHUNK_SIZE = 64 * 1024;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function isGzipHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Lightweight streaming SAX-like scanner over Premiere Pro project XML.
 * Finds `<Sequence ObjectUID="...">` elements and captures their direct `<Name>...</Name>` child.
 */
class PrprojSequenceScanner {
  private carry = '';
  private inSequence = false;
  private seqDepth = 0;
  private currentUid = '';
  private currentName: string | null = null;
  private capturingName = false;
  private nameBuf = '';
  private readonly seenIds = new Set<string>();
  readonly sequences: PrprojSequenceInfo[] = [];

  feed(chunk: string): void {
    const data = this.carry + chunk;
    this.carry = '';

    let i = 0;
    while (i < data.length) {
      if (this.capturingName) {
        const closeIdx = data.indexOf('</Name>', i);
        if (closeIdx === -1) {
          // Keep tail in case </Name> spans chunk boundary
          const keep = Math.max(0, data.length - 8);
          this.nameBuf += data.slice(i, keep);
          this.carry = data.slice(keep);
          return;
        }
        this.nameBuf += data.slice(i, closeIdx);
        this.currentName = decodeXmlEntities(this.nameBuf.trim());
        this.capturingName = false;
        this.nameBuf = '';
        i = closeIdx + 7;
        continue;
      }

      const lt = data.indexOf('<', i);
      if (lt === -1) {
        return;
      }
      const gt = data.indexOf('>', lt + 1);
      if (gt === -1) {
        this.carry = data.slice(lt);
        return;
      }

      const tag = data.slice(lt + 1, gt).trim();
      i = gt + 1;

      if (!tag || tag.startsWith('?') || tag.startsWith('!')) {
        continue;
      }

      const isClosing = tag.startsWith('/');
      const isSelfClosing = tag.endsWith('/');

      if (!this.inSequence) {
        if (!isClosing && !isSelfClosing && /^Sequence(?:\s|$)/.test(tag)) {
          const uidMatch = tag.match(/\bObjectUID\s*=\s*["']([^"']+)["']/);
          const idMatch = uidMatch ?? tag.match(/\bObjectID\s*=\s*["']([^"']+)["']/);
          if (idMatch && idMatch[1]) {
            this.inSequence = true;
            this.seqDepth = 0;
            this.currentUid = idMatch[1];
            this.currentName = null;
          }
        }
        continue;
      }

      if (isClosing) {
        const closeName = tag.slice(1).trim().split(/\s/)[0] ?? '';
        if (closeName === 'Sequence' && this.seqDepth === 0) {
          this.finalizeSequence();
        } else if (this.seqDepth > 0) {
          this.seqDepth -= 1;
        }
        continue;
      }

      const openName = tag.split(/[\s/]/)[0] ?? '';
      if (this.seqDepth === 0 && openName === 'Name' && !isSelfClosing) {
        if (this.currentName === null) {
          this.capturingName = true;
          this.nameBuf = '';
        }
        continue;
      }

      if (!isSelfClosing) {
        this.seqDepth += 1;
      }
    }
  }

  private finalizeSequence(): void {
    if (this.currentUid && this.currentName && !this.seenIds.has(this.currentUid)) {
      this.seenIds.add(this.currentUid);
      this.sequences.push({
        sequenceId: this.currentUid,
        sequenceName: this.currentName,
      });
    }
    this.inSequence = false;
    this.seqDepth = 0;
    this.currentUid = '';
    this.currentName = null;
  }

  finish(): PrprojSequenceInfo[] {
    if (this.inSequence) {
      this.finalizeSequence();
    }
    return this.sequences;
  }
}

export function scanPrprojXml(xml: string): PrprojSequenceInfo[] {
  const scanner = new PrprojSequenceScanner();
  scanner.feed(xml);
  return scanner.finish();
}

export function listPrprojSequences(bytes: Uint8Array): Result<PrprojSequenceInfo[], string> {
  if (bytes.length === 0) {
    return err('Empty .prproj input');
  }

  if (!isGzipHeader(bytes)) {
    const text = new TextDecoder('utf-8').decode(bytes);
    if (!text.includes('<PremiereData') && !text.includes('<Sequence')) {
      return err('Input is neither gzip-compressed nor valid Premiere XML');
    }
    return ok(scanPrprojXml(text));
  }

  const scanner = new PrprojSequenceScanner();
  const inflator = new pako.Inflate({ to: 'string' });
  inflator.onData = (chunk: pako.Data) => {
    if (typeof chunk === 'string') {
      scanner.feed(chunk);
    } else {
      scanner.feed(new TextDecoder('utf-8').decode(chunk));
    }
  };

  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const end = Math.min(offset + CHUNK_SIZE, bytes.length);
    const slice = bytes.subarray(offset, end);
    const isFinal = end >= bytes.length;
    inflator.push(slice, isFinal);
    if (inflator.err) {
      return err(`Failed to inflate .prproj: ${inflator.msg || String(inflator.err)}`);
    }
  }

  return ok(scanner.finish());
}
