// spec: MCP_INTEGRATION §5.1, §6.1, PLAN Phase 19

export type JsonSchemaPrimitiveType =
  | 'object'
  | 'array'
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'null';

export type JsonPrimitive = string | number | boolean | null;

/**
 * JSON Schema draft 2020-12 subset used for all Texther MCP tool input/output schemas
 * and validated at runtime by `src/core/mcp/validate.ts`.
 */
export interface JsonSchema {
  readonly type?: JsonSchemaPrimitiveType | readonly JsonSchemaPrimitiveType[];
  readonly description?: string;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | JsonSchema;
  readonly items?: JsonSchema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly enum?: readonly JsonPrimitive[];
  readonly const?: JsonPrimitive;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly exclusiveMaximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly oneOf?: readonly JsonSchema[];
  readonly anyOf?: readonly JsonSchema[];
  readonly default?: unknown;
}

export const NON_EMPTY_STRING_SCHEMA: JsonSchema = {
  type: 'string',
  minLength: 1,
};

export const SAFE_ID_SCHEMA: JsonSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 64,
  pattern: '^[A-Za-z0-9_-]{1,64}$',
};

export const MARKER_COLOR_SCHEMA: JsonSchema = {
  type: 'string',
  enum: ['green', 'red', 'purple', 'orange', 'yellow', 'white', 'blue', 'cyan'],
  description: 'Premiere Pro marker color name.',
};

export const RANGE_ARG_SCHEMA: JsonSchema = {
  description: "Timeline range: 'sequence', 'inout', or explicit { startSec, endSec } in seconds.",
  oneOf: [
    { type: 'string', enum: ['sequence', 'inout'] },
    {
      type: 'object',
      additionalProperties: false,
      required: ['startSec', 'endSec'],
      properties: {
        startSec: { type: 'number', minimum: 0 },
        endSec: { type: 'number', minimum: 0 },
      },
    },
  ],
};

export const CAPTION_FORMAT_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  description: 'Caption wrapping and timing formatting options.',
  properties: {
    maxCharsPerLine: { type: 'integer', minimum: 8, maximum: 120 },
    maxLines: { type: 'integer', enum: [1, 2] },
    maxWordsPerCaption: { type: 'integer', minimum: 0, maximum: 50 },
    minDurationSec: { type: 'number', minimum: 0.1, maximum: 10 },
    maxDurationSec: { type: 'number', minimum: 0.5, maximum: 30 },
    gapSplitMs: { type: 'number', minimum: 0, maximum: 10000 },
    cutAware: { type: 'boolean' },
  },
};

export const CAPTION_STYLE_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  description: 'Caption style preset and settings override.',
  properties: {
    preset: { type: 'string', minLength: 1 },
    settings: { type: 'object', additionalProperties: true },
  },
};

export const SEGMENT_STYLE_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: true,
  description: 'Per-segment style overrides (highlight words, color, etc.).',
  properties: {
    color: { type: 'string' },
    backgroundColor: { type: 'string' },
    highlightWords: { type: 'array', items: { type: 'integer', minimum: 0 } },
    uppercase: { type: 'boolean' },
  },
};

export const CAPTION_OP_SCHEMA: JsonSchema = {
  description: 'Atomic CaptionSet edit operation (MCP_INTEGRATION §6.1).',
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentId', 'text'],
      properties: {
        op: { const: 'set_text' },
        segmentId: NON_EMPTY_STRING_SCHEMA,
        text: { type: 'string' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentId'],
      properties: {
        op: { const: 'set_timing' },
        segmentId: NON_EMPTY_STRING_SCHEMA,
        start: { type: 'number', minimum: 0 },
        end: { type: 'number', minimum: 0 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'start', 'end', 'text'],
      properties: {
        op: { const: 'insert' },
        start: { type: 'number', minimum: 0 },
        end: { type: 'number', minimum: 0 },
        text: { type: 'string' },
        afterSegmentId: NON_EMPTY_STRING_SCHEMA,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentId'],
      properties: {
        op: { const: 'delete' },
        segmentId: NON_EMPTY_STRING_SCHEMA,
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentId'],
      properties: {
        op: { const: 'split' },
        segmentId: NON_EMPTY_STRING_SCHEMA,
        atSec: { type: 'number', minimum: 0 },
        atWordIndex: { type: 'integer', minimum: 0 },
        atCharIndex: { type: 'integer', minimum: 0 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentIds'],
      properties: {
        op: { const: 'merge' },
        segmentIds: { type: 'array', minItems: 2, items: NON_EMPTY_STRING_SCHEMA },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'find', 'replace'],
      properties: {
        op: { const: 'replace' },
        find: NON_EMPTY_STRING_SCHEMA,
        replace: { type: 'string' },
        regex: { type: 'boolean' },
        caseSensitive: { type: 'boolean' },
        wholeWord: { type: 'boolean' },
        segmentIds: { type: 'array', items: NON_EMPTY_STRING_SCHEMA },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'deltaSec'],
      properties: {
        op: { const: 'shift' },
        deltaSec: { type: 'number' },
        fromSec: { type: 'number', minimum: 0 },
        toSec: { type: 'number', minimum: 0 },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentIds', 'speaker'],
      properties: {
        op: { const: 'set_speaker' },
        segmentIds: { type: 'array', minItems: 1, items: NON_EMPTY_STRING_SCHEMA },
        speaker: { type: ['string', 'null'] },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'segmentIds', 'style'],
      properties: {
        op: { const: 'set_style' },
        segmentIds: { type: 'array', minItems: 1, items: NON_EMPTY_STRING_SCHEMA },
        style: {
          oneOf: [SEGMENT_STYLE_SCHEMA, { type: 'null' }],
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['op', 'format'],
      properties: {
        op: { const: 'reflow' },
        format: CAPTION_FORMAT_SCHEMA,
        segmentIds: { type: 'array', items: NON_EMPTY_STRING_SCHEMA },
      },
    },
  ],
};

export const CAPTION_TARGET_SCHEMA: JsonSchema = {
  type: 'string',
  enum: ['auto', 'caption-track', 'mogrt', 'raster'],
  description: 'Caption render target.',
};

export const CAPTION_RENDER_SUMMARY_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['done', 'clipsCreated', 'clipsUpdated', 'clipsRemoved', 'warnings'],
  properties: {
    done: { type: 'boolean' },
    clipsCreated: { type: 'integer', minimum: 0 },
    clipsUpdated: { type: 'integer', minimum: 0 },
    clipsRemoved: { type: 'integer', minimum: 0 },
    trackIndex: { type: 'integer', minimum: 0 },
    warnings: { type: 'array', items: { type: 'string' } },
  },
};

export const CAPTION_MUTATION_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['captionSetId', 'revision', 'segmentCount', 'language', 'target', 'rendered'],
  properties: {
    captionSetId: NON_EMPTY_STRING_SCHEMA,
    revision: { type: 'integer', minimum: 1 },
    segmentCount: { type: 'integer', minimum: 0 },
    language: { type: 'string' },
    target: { type: 'string', enum: ['caption-track', 'mogrt', 'raster'] },
    rendered: CAPTION_RENDER_SUMMARY_SCHEMA,
    changedSegmentIds: { type: 'array', items: NON_EMPTY_STRING_SCHEMA },
  },
};

export const PAGINATION_PROPERTIES: Readonly<Record<string, JsonSchema>> = {
  offset: { type: 'integer', minimum: 0, default: 0, description: 'Pagination offset (default 0).' },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 1000,
    default: 200,
    description: 'Maximum items to return (default 200, max 1000).',
  },
};

export const LONG_CALL_PROPERTIES: Readonly<Record<string, JsonSchema>> = {
  wait: {
    type: 'boolean',
    default: true,
    description: 'Wait for the job to finish before returning (default true).',
  },
  waitTimeoutSec: {
    type: 'number',
    minimum: 1,
    maximum: 600,
    default: 110,
    description: 'Maximum seconds to wait when wait=true (default 110, max 600).',
  },
};
