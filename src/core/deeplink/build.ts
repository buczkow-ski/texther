// spec: ARCHITECTURE §7.6, FEATURES §7.5 (Deep link URL builder)
import { DEEP_LINK_SCHEME, isDestructiveDeepLink, type DeepLinkRoute } from './routes';

function encodeQuery(params: [string, string][]): string {
  if (params.length === 0) return '';
  return (
    '?' +
    params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
  );
}

/**
 * Encodes path segment while keeping readable safe punctuation (`.`, `:`, `-`, `_`).
 */
function encodeSegment(seg: string): string {
  return encodeURIComponent(seg).replace(/%3A/g, ':');
}

export function buildDeepLink(link: DeepLinkRoute): string {
  const base = `${DEEP_LINK_SCHEME}://`;

  switch (link.route) {
    case 'cmd': {
      const params: [string, string][] = Object.entries(link.args);
      if (link.confirm || isDestructiveDeepLink(link)) {
        params.push(['confirm', '1']);
      }
      return `${base}cmd/${encodeSegment(link.commandId)}${encodeQuery(params)}`;
    }

    case 'macro': {
      const params: [string, string][] = link.confirm ? [['confirm', '1']] : [];
      return `${base}macro/${encodeSegment(link.macroId)}${encodeQuery(params)}`;
    }

    case 'animation': {
      const params: [string, string][] = [];
      if (link.dir !== undefined) params.push(['dir', link.dir]);
      if (link.frames !== undefined) params.push(['frames', String(link.frames)]);
      if (link.intensity !== undefined) params.push(['intensity', String(link.intensity)]);
      if (link.ease !== undefined) params.push(['ease', link.ease]);
      return `${base}animation/${encodeSegment(link.animationId)}${encodeQuery(params)}`;
    }

    case 'library': {
      const params: [string, string][] = [];
      if (link.at !== undefined) params.push(['at', link.at]);
      if (link.track !== undefined) params.push(['track', String(link.track)]);
      return `${base}library/${encodeSegment(link.itemId)}${encodeQuery(params)}`;
    }

    case 'tool':
      return `${base}tool/${encodeSegment(link.toolId)}`;

    case 'searchbar': {
      const params: [string, string][] = link.query !== undefined ? [['q', link.query]] : [];
      return `${base}searchbar${encodeQuery(params)}`;
    }

    case 'paste-image':
      return `${base}paste-image`;

    case 'timer':
      return `${base}timer/${encodeSegment(link.action)}`;
  }
}
