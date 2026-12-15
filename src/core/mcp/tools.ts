// spec: MCP_INTEGRATION §3.1, §5, §5.1, §5.2, PLAN Phase 19
import { err, ok, type Result } from '../util/result';
import {
  CAPTION_FORMAT_SCHEMA,
  CAPTION_MUTATION_OUTPUT_SCHEMA,
  CAPTION_OP_SCHEMA,
  CAPTION_STYLE_SCHEMA,
  CAPTION_TARGET_SCHEMA,
  LONG_CALL_PROPERTIES,
  MARKER_COLOR_SCHEMA,
  NON_EMPTY_STRING_SCHEMA,
  PAGINATION_PROPERTIES,
  RANGE_ARG_SCHEMA,
  SAFE_ID_SCHEMA,
  type JsonSchema,
} from './schemas';
import { MCP_KNOWN_COMMANDS_BY_ID } from './types';
import { MCP_SUPPORTED_VERSIONS } from './versions';

export type McpPermissionLevel = 'read' | 'edit' | 'full';

export interface McpToolAnnotations {
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: false;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly permission: McpPermissionLevel;
  readonly requiresFrames?: boolean;
  readonly destructive?: boolean;
  readonly annotations: McpToolAnnotations;
  readonly inputSchema: JsonSchema;
  readonly outputSchema: JsonSchema;
}

export interface McpResourceDefinition {
  readonly uri: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface McpResourceTemplateDefinition {
  readonly uriTemplate: string;
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface McpPromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

export interface McpPromptDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly arguments: readonly McpPromptArgument[];
}

export interface McpRenderedPrompt {
  readonly description: string;
  readonly messages: readonly {
    readonly role: 'user';
    readonly content: { readonly type: 'text'; readonly text: string };
  }[];
}

export interface McpWireTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations: McpToolAnnotations;
  readonly inputSchema: JsonSchema;
  readonly outputSchema: JsonSchema;
}

export interface McpManifest {
  readonly schemaVersion: 1;
  readonly registryVersion: number;
  readonly protocolVersions: readonly string[];
  readonly serverInfo: {
    readonly name: 'texther';
    readonly title: 'Texther for Premiere Pro';
    readonly version: string;
  };
  readonly instructions: string;
  readonly tools: readonly McpToolDefinition[];
  readonly resources: readonly McpResourceDefinition[];
  readonly resourceTemplates: readonly McpResourceTemplateDefinition[];
  readonly prompts: readonly McpPromptDefinition[];
}

export const MCP_SERVER_INSTRUCTIONS =
  'Texther exposes Adobe Premiere Pro sequences, transcripts, and Caption Sets locally. ' +
  'Always call texther_status first to inspect the active sequence, installed models, capabilities, permission level, and uiLanguage. ' +
  'Reply to the user in their language (uiLanguage from texther_status unless the user writes in another language). ' +
  'All timestamps are floating-point seconds on the sequence timeline, and sequenceId is optional everywhere (defaults to the active sequence). ' +
  'Captions are stored as shared Caption Sets with integer revisions so humans and agents edit the same source of truth. ' +
  'When modifying a Caption Set with edit_captions, pass expectedRevision from your last read; on REVISION_CONFLICT, call get_caption_set and retry against the latest revision. ' +
  'Use create_captions with source.kind="captionSet" to duplicate a set (for example, to translate captions onto a separate track) while preserving timing.';

const READ_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const EDIT_NON_IDEMPOTENT: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const EDIT_IDEMPOTENT: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const DESTRUCTIVE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  // 1. texther_status
  {
    name: 'texther_status',
    title: 'Texther Status',
    description:
      'Returns Texther and helper versions, Premiere Pro version, active project and sequence summary, capabilities, installed models, uiLanguage, and MCP permission level.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['textherVersion', 'uiLanguage', 'mcpPermission'],
      properties: {
        textherVersion: { type: 'string' },
        helperVersion: { type: ['string', 'null'] },
        premiereVersion: { type: ['string', 'null'] },
        projectName: { type: ['string', 'null'] },
        activeSequence: { type: ['object', 'null'] },
        capabilities: { type: 'object' },
        modelsInstalled: { type: 'array', items: { type: 'string' } },
        uiLanguage: { type: 'string' },
        mcpPermission: { type: 'string', enum: ['read', 'edit', 'full'] },
        allowFrames: { type: 'boolean' },
      },
    },
  },

  // 2. list_sequences
  {
    name: 'list_sequences',
    title: 'List Sequences',
    description: 'Lists sequences in the open Premiere Pro project with id, name, duration, fps, frame size, and active status.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['sequences', 'total'],
      properties: {
        sequences: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'name', 'durationSec', 'fps', 'width', 'height', 'isActive'],
            properties: {
              id: NON_EMPTY_STRING_SCHEMA,
              name: { type: 'string' },
              durationSec: { type: 'number', minimum: 0 },
              fps: { type: 'number', exclusiveMinimum: 0 },
              width: { type: 'integer', minimum: 1 },
              height: { type: 'integer', minimum: 1 },
              isActive: { type: 'boolean' },
            },
          },
        },
        total: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 3. get_sequence
  {
    name: 'get_sequence',
    title: 'Get Sequence',
    description:
      'Returns detailed track metadata, marker count, In/Out range, playhead, duration, fps, frame size, and optionally a paginated clip list.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        includeClips: { type: 'boolean', default: false },
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['id', 'name', 'durationSec', 'fps', 'width', 'height', 'playheadSec', 'tracks'],
      properties: {
        id: NON_EMPTY_STRING_SCHEMA,
        name: { type: 'string' },
        durationSec: { type: 'number', minimum: 0 },
        fps: { type: 'number', exclusiveMinimum: 0 },
        width: { type: 'integer', minimum: 1 },
        height: { type: 'integer', minimum: 1 },
        playheadSec: { type: 'number', minimum: 0 },
        inOut: { type: ['object', 'null'] },
        markerCount: { type: 'integer', minimum: 0 },
        tracks: { type: 'array', items: { type: 'object' } },
        clips: { type: 'array', items: { type: 'object' } },
        totalClips: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 4. get_transcript
  {
    name: 'get_transcript',
    title: 'Get Transcript',
    description:
      'Reads a cached transcript for the sequence or range at text, segments, or words detail level. Returns NO_TRANSCRIPT if none exists yet.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        transcriptId: NON_EMPTY_STRING_SCHEMA,
        range: RANGE_ARG_SCHEMA,
        detail: { type: 'string', enum: ['text', 'segments', 'words'], default: 'segments' },
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['transcriptId', 'language', 'durationSec', 'detail', 'total'],
      properties: {
        transcriptId: NON_EMPTY_STRING_SCHEMA,
        language: { type: 'string' },
        durationSec: { type: 'number', minimum: 0 },
        detail: { type: 'string', enum: ['text', 'segments', 'words'] },
        text: { type: 'string' },
        segments: { type: 'array', items: { type: 'object' } },
        words: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 5. list_caption_sets
  {
    name: 'list_caption_sets',
    title: 'List Caption Sets',
    description:
      'Lists Caption Sets for a sequence with id, name, language, target, segment count, revision, and rendered state.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSets', 'total'],
      properties: {
        captionSets: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'name', 'language', 'target', 'segmentCount', 'revision', 'rendered'],
            properties: {
              id: NON_EMPTY_STRING_SCHEMA,
              name: { type: 'string' },
              language: { type: 'string' },
              target: { type: 'string', enum: ['caption-track', 'mogrt', 'raster'] },
              segmentCount: { type: 'integer', minimum: 0 },
              revision: { type: 'integer', minimum: 1 },
              rendered: { type: 'boolean' },
            },
          },
        },
        total: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 6. get_caption_set
  {
    name: 'get_caption_set',
    title: 'Get Caption Set',
    description: 'Reads a Caption Set and its paginated segments, optionally including word-level timestamps.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        includeWords: { type: 'boolean', default: false },
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['id', 'name', 'sequenceId', 'language', 'target', 'revision', 'segments', 'total'],
      properties: {
        id: NON_EMPTY_STRING_SCHEMA,
        name: { type: 'string' },
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        language: { type: 'string' },
        target: { type: 'string', enum: ['caption-track', 'mogrt', 'raster'] },
        revision: { type: 'integer', minimum: 1 },
        style: { type: 'object' },
        format: { type: 'object' },
        segments: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 7. list_markers
  {
    name: 'list_markers',
    title: 'List Markers',
    description: 'Lists timeline markers on the sequence with time, duration, name, comment, and color.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        range: RANGE_ARG_SCHEMA,
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['markers', 'total'],
      properties: {
        markers: {
          type: 'array',
          items: {
            type: 'object',
            required: ['guid', 'timeSec', 'durationSec', 'name', 'comment', 'color'],
            properties: {
              guid: NON_EMPTY_STRING_SCHEMA,
              timeSec: { type: 'number', minimum: 0 },
              durationSec: { type: 'number', minimum: 0 },
              name: { type: 'string' },
              comment: { type: 'string' },
              color: MARKER_COLOR_SCHEMA,
            },
          },
        },
        total: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 8. list_commands
  {
    name: 'list_commands',
    title: 'List Commands',
    description: 'Searches the Texther command registry by query and category to discover command IDs for run_command.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string' },
        category: { type: 'string' },
        ...PAGINATION_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['commands', 'total'],
      properties: {
        commands: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'title', 'category'],
            properties: {
              id: NON_EMPTY_STRING_SCHEMA,
              title: { type: 'string' },
              subtitle: { type: 'string' },
              category: { type: 'string' },
              destructive: { type: 'boolean' },
            },
          },
        },
        total: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 9. get_job
  {
    name: 'get_job',
    title: 'Get Job',
    description: 'Returns the status, progress, and result (when finished) of a long-running Texther background job.',
    permission: 'read',
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['jobId'],
      properties: {
        jobId: SAFE_ID_SCHEMA,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['jobId', 'state', 'progress'],
      properties: {
        jobId: SAFE_ID_SCHEMA,
        kind: { type: 'string' },
        state: { type: 'string', enum: ['queued', 'running', 'done', 'failed', 'cancelled'] },
        progress: { type: 'number', minimum: 0, maximum: 1 },
        stage: { type: 'string' },
        result: { type: ['object', 'null'] },
        error: { type: ['object', 'null'] },
      },
    },
  },

  // 10. get_frame
  {
    name: 'get_frame',
    title: 'Get Program Frame',
    description:
      'Exports a PNG frame from the sequence at timeSec (or playhead) scaled to maxWidth <= 1024 (default 768). Requires settings.mcp.allowFrames.',
    permission: 'read',
    requiresFrames: true,
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        timeSec: { type: 'number', minimum: 0 },
        maxWidth: { type: 'integer', minimum: 64, maximum: 1024, default: 768 },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['timeSec', 'width', 'height', 'mimeType'],
      properties: {
        timeSec: { type: 'number', minimum: 0 },
        width: { type: 'integer', minimum: 1 },
        height: { type: 'integer', minimum: 1 },
        mimeType: { const: 'image/png' },
      },
    },
  },

  // 11. transcribe
  {
    name: 'transcribe',
    title: 'Transcribe Sequence',
    description:
      'Runs offline speech-to-text transcription on the sequence audio tracks and caches the word-timestamped transcript.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        language: { type: 'string', minLength: 2, default: 'auto' },
        model: { type: 'string', enum: ['fast', 'precise'], default: 'fast' },
        task: { type: 'string', enum: ['transcribe', 'translate'], default: 'transcribe' },
        range: RANGE_ARG_SCHEMA,
        tracks: { type: 'array', items: { type: 'integer', minimum: 0 } },
        initialPrompt: { type: 'string', maxLength: 500 },
        ...LONG_CALL_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['status'],
      properties: {
        status: { type: 'string', enum: ['done', 'running'] },
        jobId: SAFE_ID_SCHEMA,
        transcriptId: NON_EMPTY_STRING_SCHEMA,
        language: { type: 'string' },
        wordCount: { type: 'integer', minimum: 0 },
        durationSec: { type: 'number', minimum: 0 },
      },
    },
  },

  // 12. create_captions
  {
    name: 'create_captions',
    title: 'Create Captions',
    description:
      'Creates a new Caption Set from transcription, an existing transcript, explicit segments, an SRT file, or by duplicating an existing Caption Set, and optionally renders it to the timeline.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['source'],
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        name: NON_EMPTY_STRING_SCHEMA,
        language: { type: 'string', minLength: 2 },
        source: {
          description: 'Caption source definition.',
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind'],
              properties: {
                kind: { const: 'transcribe' },
                language: { type: 'string', minLength: 2 },
                model: { type: 'string', enum: ['fast', 'precise'] },
                range: RANGE_ARG_SCHEMA,
                tracks: { type: 'array', items: { type: 'integer', minimum: 0 } },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind'],
              properties: {
                kind: { const: 'transcript' },
                transcriptId: NON_EMPTY_STRING_SCHEMA,
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'segments'],
              properties: {
                kind: { const: 'segments' },
                segments: {
                  type: 'array',
                  minItems: 1,
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['start', 'end', 'text'],
                    properties: {
                      start: { type: 'number', minimum: 0 },
                      end: { type: 'number', minimum: 0 },
                      text: { type: 'string' },
                      speaker: { type: 'string' },
                    },
                  },
                },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'path'],
              properties: {
                kind: { const: 'srt' },
                path: NON_EMPTY_STRING_SCHEMA,
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'captionSetId', 'keepTiming'],
              properties: {
                kind: { const: 'captionSet' },
                captionSetId: SAFE_ID_SCHEMA,
                keepTiming: { const: true },
              },
            },
          ],
        },
        format: CAPTION_FORMAT_SCHEMA,
        target: CAPTION_TARGET_SCHEMA,
        style: CAPTION_STYLE_SCHEMA,
        render: { type: 'boolean', default: true },
        ...LONG_CALL_PROPERTIES,
      },
    },
    outputSchema: {
      oneOf: [
        CAPTION_MUTATION_OUTPUT_SCHEMA,
        {
          type: 'object',
          additionalProperties: false,
          required: ['status', 'jobId'],
          properties: {
            status: { const: 'running' },
            jobId: SAFE_ID_SCHEMA,
          },
        },
      ],
    },
  },

  // 13. edit_captions
  {
    name: 'edit_captions',
    title: 'Edit Captions',
    description:
      'Atomically applies a batch of CaptionOp edits to a Caption Set with optimistic concurrency via expectedRevision, then diff-renders changes to the timeline.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId', 'ops'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        expectedRevision: { type: 'integer', minimum: 1 },
        ops: {
          type: 'array',
          minItems: 1,
          items: CAPTION_OP_SCHEMA,
        },
        render: { type: 'boolean', default: true },
      },
    },
    outputSchema: CAPTION_MUTATION_OUTPUT_SCHEMA,
  },

  // 14. style_captions
  {
    name: 'style_captions',
    title: 'Style Captions',
    description: 'Updates a Caption Set render target, style preset, or style settings, and optionally re-renders.',
    permission: 'edit',
    annotations: EDIT_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        expectedRevision: { type: 'integer', minimum: 1 },
        target: CAPTION_TARGET_SCHEMA,
        style: CAPTION_STYLE_SCHEMA,
        render: { type: 'boolean', default: true },
      },
    },
    outputSchema: CAPTION_MUTATION_OUTPUT_SCHEMA,
  },

  // 15. render_captions
  {
    name: 'render_captions',
    title: 'Render Captions',
    description: 'Diff-renders a Caption Set onto the Premiere Pro sequence timeline.',
    permission: 'edit',
    annotations: EDIT_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        target: CAPTION_TARGET_SCHEMA,
        trackIndex: { type: 'integer', minimum: 0 },
        forceFullRender: { type: 'boolean', default: false },
      },
    },
    outputSchema: CAPTION_MUTATION_OUTPUT_SCHEMA,
  },

  // 16. export_captions
  {
    name: 'export_captions',
    title: 'Export Captions',
    description:
      'Exports a Caption Set to SRT, VTT, JSON, or TXT at an allowed path (project folder or Texther Media), and optionally returns inline content (<= 200 KB).',
    permission: 'edit',
    annotations: EDIT_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId', 'format'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        format: { type: 'string', enum: ['srt', 'vtt', 'json', 'txt'] },
        path: NON_EMPTY_STRING_SCHEMA,
        returnInline: { type: 'boolean', default: false },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['format', 'bytesWritten'],
      properties: {
        format: { type: 'string', enum: ['srt', 'vtt', 'json', 'txt'] },
        path: { type: 'string' },
        bytesWritten: { type: 'integer', minimum: 0 },
        content: { type: 'string' },
      },
    },
  },

  // 17. add_markers
  {
    name: 'add_markers',
    title: 'Add Markers',
    description: 'Creates one or more timeline markers on the sequence, optionally syncing them to Notes.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['markers'],
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        createNotes: { type: 'boolean', default: false },
        notebookId: NON_EMPTY_STRING_SCHEMA,
        markers: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['timeSec', 'name'],
            properties: {
              timeSec: { type: 'number', minimum: 0 },
              durationSec: { type: 'number', minimum: 0, default: 0 },
              name: NON_EMPTY_STRING_SCHEMA,
              comment: { type: 'string' },
              color: MARKER_COLOR_SCHEMA,
            },
          },
        },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['created', 'markerGuids'],
      properties: {
        created: { type: 'integer', minimum: 0 },
        markerGuids: { type: 'array', items: NON_EMPTY_STRING_SCHEMA },
      },
    },
  },

  // 18. add_notes
  {
    name: 'add_notes',
    title: 'Add Notes',
    description: 'Adds notes to a Texther project notebook with optional timecodes and sequence marker synchronization.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['notes'],
      properties: {
        notebookId: NON_EMPTY_STRING_SCHEMA,
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        syncMarkers: { type: 'boolean', default: true },
        notes: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['text'],
            properties: {
              text: NON_EMPTY_STRING_SCHEMA,
              tcSec: { type: 'number', minimum: 0 },
              endSec: { type: 'number', minimum: 0 },
              author: { type: 'string' },
            },
          },
        },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['notebookId', 'added', 'noteIds'],
      properties: {
        notebookId: NON_EMPTY_STRING_SCHEMA,
        added: { type: 'integer', minimum: 0 },
        noteIds: { type: 'array', items: NON_EMPTY_STRING_SCHEMA },
      },
    },
  },

  // 19. set_playhead
  {
    name: 'set_playhead',
    title: 'Set Playhead',
    description: 'Moves the sequence playhead to timeSec (seconds on the sequence timeline).',
    permission: 'edit',
    annotations: EDIT_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['timeSec'],
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        timeSec: { type: 'number', minimum: 0 },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['timeSec'],
      properties: {
        timeSec: { type: 'number', minimum: 0 },
      },
    },
  },

  // 20. apply_animation
  {
    name: 'apply_animation',
    title: 'Apply Animation',
    description: 'Applies a Texther Manual Animation recipe or saved profile to selected clips or explicit clip node IDs.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        animationId: NON_EMPTY_STRING_SCHEMA,
        profileId: NON_EMPTY_STRING_SCHEMA,
        direction: { type: 'string', enum: ['in', 'out', 'both'], default: 'in' },
        frames: { type: 'integer', minimum: 2, maximum: 120, default: 12 },
        intensity: { type: 'number', minimum: 0.25, maximum: 2, default: 1 },
        ease: { type: 'string' },
        clipNodeIds: { type: 'array', minItems: 1, items: NON_EMPTY_STRING_SCHEMA },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['clipsUpdated', 'warnings'],
      properties: {
        clipsUpdated: { type: 'integer', minimum: 0 },
        warnings: { type: 'array', items: { type: 'string' } },
      },
    },
  },

  // 21. run_command
  {
    name: 'run_command',
    title: 'Run Command',
    description:
      'Executes a registered Texther command by id (discoverable via list_commands). Destructive commands require full permission.',
    permission: 'edit',
    annotations: EDIT_NON_IDEMPOTENT,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['commandId'],
      properties: {
        commandId: NON_EMPTY_STRING_SCHEMA,
        args: { type: 'object', additionalProperties: true },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['commandId', 'ok'],
      properties: {
        commandId: NON_EMPTY_STRING_SCHEMA,
        ok: { type: 'boolean' },
        message: { type: 'string' },
        data: { type: ['object', 'null'] },
      },
    },
  },

  // 22. cut_silence
  {
    name: 'cut_silence',
    title: 'Cut Silence',
    description:
      'Analyzes or removes silent intervals on the sequence. Analyze needs read; apply on a copy (default) needs edit; apply in place needs full permission.',
    permission: 'edit',
    destructive: true,
    annotations: DESTRUCTIVE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        mode: { type: 'string', enum: ['analyze', 'apply'] },
        range: RANGE_ARG_SCHEMA,
        tracks: { type: 'array', items: { type: 'integer', minimum: 0 } },
        thresholdDb: {
          oneOf: [
            { const: 'auto' },
            { type: 'number', minimum: -80, maximum: 0 },
          ],
        },
        minSilenceMs: { type: 'integer', minimum: 100, maximum: 10000, default: 500 },
        paddingBeforeMs: { type: 'integer', minimum: 0, maximum: 2000, default: 120 },
        paddingAfterMs: { type: 'integer', minimum: 0, maximum: 2000, default: 180 },
        detectBreaths: { type: 'boolean', default: false },
        breathAction: { type: 'string', enum: ['cut', 'lower', 'mark'], default: 'mark' },
        outputMode: { type: 'string', enum: ['ripple', 'disable', 'markers'], default: 'ripple' },
        workOnCopy: { type: 'boolean', default: true },
        allTracks: { type: 'boolean', default: true },
        ...LONG_CALL_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['status'],
      properties: {
        status: { type: 'string', enum: ['done', 'running'] },
        jobId: SAFE_ID_SCHEMA,
        cutCount: { type: 'integer', minimum: 0 },
        removedSec: { type: 'number', minimum: 0 },
        newDurationSec: { type: 'number', minimum: 0 },
        newSequenceId: NON_EMPTY_STRING_SCHEMA,
        cuts: { type: 'array', items: { type: 'object' } },
      },
    },
  },

  // 23. censor
  {
    name: 'censor',
    title: 'Auto Censor',
    description:
      'Scans a sequence transcript for profanity (read) or applies volume dips/beeps/cuts (full permission).',
    permission: 'full',
    destructive: true,
    annotations: DESTRUCTIVE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: {
        sequenceId: NON_EMPTY_STRING_SCHEMA,
        mode: { type: 'string', enum: ['scan', 'apply'] },
        languages: {
          type: 'array',
          items: { type: 'string', minLength: 2, pattern: '^[a-z]{2,3}(-[A-Za-z]{2,4})?$' },
        },
        method: { type: 'string', enum: ['volume-dip', 'cut-disable'], default: 'volume-dip' },
        sound: { type: 'string', enum: ['beep', 'sfx', 'silence'], default: 'beep' },
        sfxPath: NON_EMPTY_STRING_SCHEMA,
        paddingMs: { type: 'integer', minimum: 0, maximum: 500, default: 40 },
        tracks: { type: 'array', items: { type: 'integer', minimum: 0 } },
        hitIds: { type: 'array', items: { type: 'integer', minimum: 0 } },
        ...LONG_CALL_PROPERTIES,
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: true,
      required: ['status'],
      properties: {
        status: { type: 'string', enum: ['done', 'running'] },
        jobId: SAFE_ID_SCHEMA,
        hitCount: { type: 'integer', minimum: 0 },
        hits: { type: 'array', items: { type: 'object' } },
        appliedCount: { type: 'integer', minimum: 0 },
      },
    },
  },

  // 24. delete_caption_set
  {
    name: 'delete_caption_set',
    title: 'Delete Caption Set',
    description:
      'Deletes a Caption Set and optionally removes its rendered clips or caption track from the Premiere Pro timeline.',
    permission: 'full',
    destructive: true,
    annotations: DESTRUCTIVE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        removeFromTimeline: { type: 'boolean', default: false },
      },
    },
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['captionSetId', 'deleted', 'clipsRemoved', 'warnings'],
      properties: {
        captionSetId: SAFE_ID_SCHEMA,
        deleted: { type: 'boolean' },
        clipsRemoved: { type: 'integer', minimum: 0 },
        warnings: { type: 'array', items: { type: 'string' } },
      },
    },
  },
];

export const MCP_TOOLS_BY_NAME: ReadonlyMap<string, McpToolDefinition> = new Map(
  MCP_TOOLS.map((t) => [t.name, t]),
);

export function getMcpTool(name: string): McpToolDefinition | undefined {
  return MCP_TOOLS_BY_NAME.get(name);
}

/**
 * Resolves the effective permission required for a given tool invocation, handling
 * mode-dependent tools (`cut_silence`, `censor`) per MCP_INTEGRATION §5.
 */
export function resolveEffectiveToolPermission(
  tool: McpToolDefinition,
  args: Readonly<Record<string, unknown>>,
): { readonly permission: McpPermissionLevel; readonly destructive: boolean } {
  if (tool.name === 'cut_silence') {
    if (args['mode'] === 'analyze') {
      return { permission: 'read', destructive: false };
    }
    const workOnCopy = args['workOnCopy'] !== false;
    if (workOnCopy) {
      return { permission: 'edit', destructive: false };
    }
    return { permission: 'full', destructive: true };
  }

  if (tool.name === 'censor') {
    if (args['mode'] === 'scan') {
      return { permission: 'read', destructive: false };
    }
    return { permission: 'full', destructive: true };
  }

  if (tool.name === 'run_command') {
    const commandId = typeof args['commandId'] === 'string' ? args['commandId'] : '';
    const known = MCP_KNOWN_COMMANDS_BY_ID.get(commandId);
    if (known) {
      return { permission: known.permission, destructive: known.destructive };
    }
    // Unknown commands pass through at edit level so the handler can return NOT_FOUND cleanly
    return { permission: 'edit', destructive: false };
  }

  return {
    permission: tool.permission,
    destructive: Boolean(tool.destructive),
  };
}

export const MCP_RESOURCES: readonly McpResourceDefinition[] = [
  {
    uri: 'texther://status',
    name: 'texther_status',
    title: 'Texther Status',
    description: 'Current Texther, Premiere Pro, active sequence, and MCP status JSON.',
    mimeType: 'application/json',
  },
];

export const MCP_RESOURCE_TEMPLATES: readonly McpResourceTemplateDefinition[] = [
  {
    uriTemplate: 'texther://sequence/{sequenceId}/transcript',
    name: 'sequence_transcript',
    title: 'Sequence Transcript',
    description: 'Plain-text transcript paragraphs with timeline timestamps for a sequence.',
    mimeType: 'text/plain',
  },
  {
    uriTemplate: 'texther://captionset/{captionSetId}',
    name: 'captionset_json',
    title: 'Caption Set JSON',
    description: 'Full Caption Set JSON payload including segments, style, format, and revision.',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'texther://captionset/{captionSetId}.srt',
    name: 'captionset_srt',
    title: 'Caption Set SRT',
    description: 'SubRip (.srt) export of a Caption Set.',
    mimeType: 'text/plain',
  },
];

export const MCP_PROMPTS: readonly McpPromptDefinition[] = [
  {
    name: 'caption_sequence',
    title: 'Caption Sequence',
    description: 'Create captions for the active sequence, verify them, and fix obvious recognition errors.',
    arguments: [
      {
        name: 'language',
        description: 'ISO-639-1 language code (e.g. "pl", "en") or "auto".',
        required: false,
      },
      {
        name: 'style',
        description: 'Optional caption style preset name (e.g. "karaoke", "bold-pop").',
        required: false,
      },
    ],
  },
  {
    name: 'proofread_captions',
    title: 'Proofread Captions',
    description: 'Fix spelling, punctuation, and casing in a Caption Set without altering timing.',
    arguments: [
      {
        name: 'captionSetId',
        description: 'ID of the Caption Set to proofread.',
        required: true,
      },
    ],
  },
  {
    name: 'translate_captions',
    title: 'Translate Captions',
    description: 'Duplicate a Caption Set, translate every segment keeping timing, and render on a separate track.',
    arguments: [
      {
        name: 'captionSetId',
        description: 'ID of the source Caption Set.',
        required: true,
      },
      {
        name: 'targetLanguage',
        description: 'Target ISO-639-1 language code or language name (e.g. "en", "pl").',
        required: true,
      },
    ],
  },
  {
    name: 'shorten_captions',
    title: 'Shorten Captions',
    description: 'Condense long caption segments for vertical video within a character limit.',
    arguments: [
      {
        name: 'captionSetId',
        description: 'ID of the Caption Set to shorten.',
        required: true,
      },
      {
        name: 'maxChars',
        description: 'Target maximum characters per line (default 20).',
        required: false,
      },
    ],
  },
];

export function renderMcpPrompt(
  name: string,
  args: Readonly<Record<string, string>> = {},
): Result<McpRenderedPrompt, string> {
  const prompt = MCP_PROMPTS.find((p) => p.name === name);
  if (!prompt) {
    return err(`Unknown prompt "${name}"`);
  }

  for (const argDef of prompt.arguments) {
    if (argDef.required) {
      const val = args[argDef.name];
      if (!val || val.trim().length === 0) {
        return err(`Missing required prompt argument "${argDef.name}"`);
      }
    }
  }

  const replyLangRule =
    'Call texther_status first and reply to the user in uiLanguage (unless the user asked in another language).';

  switch (name) {
    case 'caption_sequence': {
      const lang = args['language']?.trim() || 'auto';
      const style = args['style']?.trim();
      const styleClause = style ? ` using style "${style}"` : '';
      return ok({
        description: prompt.description,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Create captions for the active sequence in language "${lang}"${styleClause} ` +
                'using create_captions; inspect the result with get_caption_set; and fix any obvious speech-recognition errors with edit_captions using expectedRevision.',
            },
          },
        ],
      });
    }
    case 'proofread_captions': {
      const id = args['captionSetId']!.trim();
      return ok({
        description: prompt.description,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Read Caption Set "${id}" with get_caption_set. ` +
                'Fix spelling, punctuation, capitalization, and terminology without changing segment timings. ' +
                'Apply all corrections in a single edit_captions batch with expectedRevision set to the revision you read.',
            },
          },
        ],
      });
    }
    case 'translate_captions': {
      const id = args['captionSetId']!.trim();
      const targetLang = args['targetLanguage']!.trim();
      return ok({
        description: prompt.description,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Read Caption Set "${id}" with get_caption_set. ` +
                `Duplicate it with create_captions using source { kind: "captionSet", captionSetId: "${id}", keepTiming: true } and language "${targetLang}" (render: false). ` +
                'Translate each segment keeping its exact timing and respecting maxCharsPerLine, apply the translated text via edit_captions with expectedRevision, and render the translated set onto a separate track.',
            },
          },
        ],
      });
    }
    case 'shorten_captions': {
      const id = args['captionSetId']!.trim();
      const maxChars = args['maxChars']?.trim() || '20';
      return ok({
        description: prompt.description,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Read Caption Set "${id}" with get_caption_set. ` +
                `Condense long captions for vertical video so lines stay within ${maxChars} characters per line while preserving meaning and timing. ` +
                'Apply edits via edit_captions using expectedRevision.',
            },
          },
        ],
      });
    }
    default:
      return err(`Unsupported prompt "${name}"`);
  }
}

export function toWireTool(tool: McpToolDefinition): McpWireTool {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    annotations: tool.annotations,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
  };
}

export function buildMcpManifest(version: string, registryVersion = 1): McpManifest {
  return {
    schemaVersion: 1,
    registryVersion,
    protocolVersions: [...MCP_SUPPORTED_VERSIONS],
    serverInfo: {
      name: 'texther',
      title: 'Texther for Premiere Pro',
      version,
    },
    instructions: MCP_SERVER_INSTRUCTIONS,
    tools: MCP_TOOLS,
    resources: MCP_RESOURCES,
    resourceTemplates: MCP_RESOURCE_TEMPLATES,
    prompts: MCP_PROMPTS,
  };
}
