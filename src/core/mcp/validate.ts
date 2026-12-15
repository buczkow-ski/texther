// spec: MCP_INTEGRATION §3.1, §5.1, PLAN Phase 19
import { err, ok, type Result } from '../util/result';
import { type JsonSchema, type JsonSchemaPrimitiveType } from './schemas';
import { getMcpTool } from './tools';

export interface ValidationError {
  readonly path: string;
  readonly message: string;
}

function getValueType(value: unknown): JsonSchemaPrimitiveType {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number';
  }
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'boolean';
  return 'object';
}

function matchesType(value: unknown, expected: JsonSchemaPrimitiveType): boolean {
  if (expected === 'null') return value === null;
  if (expected === 'array') return Array.isArray(value);
  if (expected === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value);
  if (expected === 'integer') return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value);
  if (expected === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (expected === 'string') return typeof value === 'string';
  if (expected === 'boolean') return typeof value === 'boolean';
  return false;
}

function jsonPrimitiveEquals(a: unknown, b: unknown): boolean {
  return a === b;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Checks if a candidate schema in oneOf/anyOf matches a discriminator (`const` property) on an object.
 */
function discriminatorScore(value: unknown, branch: JsonSchema): number {
  let score = 0;
  if (branch.type !== undefined) {
    const allowed = Array.isArray(branch.type) ? branch.type : [branch.type];
    if (allowed.some((t) => matchesType(value, t))) {
      score += 5;
    } else {
      score -= 5;
    }
  }
  if (!isPlainObject(value) || !branch.properties) return score;
  for (const [key, propSchema] of Object.entries(branch.properties)) {
    if (propSchema.const !== undefined) {
      if (value[key] === propSchema.const) {
        score += 10;
      } else if (key in value) {
        score -= 5;
      }
    }
  }
  return score;
}

function validateNode(value: unknown, schema: JsonSchema, path: string, out: ValidationError[]): void {
  // const check
  if (schema.const !== undefined) {
    if (!jsonPrimitiveEquals(value, schema.const)) {
      out.push({ path, message: `must equal ${JSON.stringify(schema.const)}` });
      return;
    }
  }

  // enum check
  if (schema.enum !== undefined) {
    if (!schema.enum.some((entry) => jsonPrimitiveEquals(value, entry))) {
      out.push({
        path,
        message: `must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`,
      });
      return;
    }
  }

  // type check
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const okType = allowed.some((t) => matchesType(value, t));
    if (!okType) {
      const actual =
        typeof value === 'number' && !Number.isFinite(value) ? 'non-finite number' : getValueType(value);
      out.push({
        path,
        message: `expected type ${allowed.join(' | ')}, got ${actual}`,
      });
      return;
    }
  }

  // string constraints
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      out.push({ path, message: `string length must be >= ${schema.minLength}` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      out.push({ path, message: `string length must be <= ${schema.maxLength}` });
    }
    if (schema.pattern !== undefined) {
      const re = new RegExp(schema.pattern);
      if (!re.test(value)) {
        out.push({ path, message: `string must match pattern /${schema.pattern}/` });
      }
    }
  }

  // number constraints
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      out.push({ path, message: 'number must be finite' });
    } else {
      if (schema.minimum !== undefined && value < schema.minimum) {
        out.push({ path, message: `must be >= ${schema.minimum}` });
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        out.push({ path, message: `must be <= ${schema.maximum}` });
      }
      if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
        out.push({ path, message: `must be > ${schema.exclusiveMinimum}` });
      }
      if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) {
        out.push({ path, message: `must be < ${schema.exclusiveMaximum}` });
      }
    }
  }

  // array constraints
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      out.push({ path, message: `must have at least ${schema.minItems} item(s)` });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      out.push({ path, message: `must have at most ${schema.maxItems} item(s)` });
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i++) {
        validateNode(value[i], schema.items, `${path}[${i}]`, out);
      }
    }
  }

  // object constraints
  if (isPlainObject(value)) {
    if (schema.required !== undefined) {
      for (const reqKey of schema.required) {
        if (!(reqKey in value) || value[reqKey] === undefined) {
          out.push({ path: `${path}.${reqKey}`, message: 'required property is missing' });
        }
      }
    }

    const props = schema.properties ?? {};
    for (const [key, val] of Object.entries(value)) {
      if (val === undefined) continue;
      const propPath = `${path}.${key}`;
      const propSchema = props[key];
      if (propSchema !== undefined) {
        validateNode(val, propSchema, propPath, out);
      } else if (schema.additionalProperties === false) {
        out.push({ path: propPath, message: `unexpected property "${key}"` });
      } else if (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null) {
        validateNode(val, schema.additionalProperties, propPath, out);
      }
    }
  }

  // oneOf
  if (schema.oneOf !== undefined && schema.oneOf.length > 0) {
    const branchResults = schema.oneOf.map((branch) => {
      const errs: ValidationError[] = [];
      validateNode(value, branch, path, errs);
      return { branch, errs, discScore: discriminatorScore(value, branch) };
    });
    const matched = branchResults.filter((r) => r.errs.length === 0);
    if (matched.length === 0) {
      // Pick the closest branch (highest discriminator score, then fewest errors) for path-specific feedback
      branchResults.sort((a, b) => {
        if (b.discScore !== a.discScore) return b.discScore - a.discScore;
        return a.errs.length - b.errs.length;
      });
      const best = branchResults[0]!;
      out.push(...best.errs);
    } else if (matched.length > 1) {
      out.push({ path, message: `value matched ${matched.length} oneOf schemas; expected exactly 1` });
    }
  }

  // anyOf
  if (schema.anyOf !== undefined && schema.anyOf.length > 0) {
    const branchResults = schema.anyOf.map((branch) => {
      const errs: ValidationError[] = [];
      validateNode(value, branch, path, errs);
      return { branch, errs, discScore: discriminatorScore(value, branch) };
    });
    const matched = branchResults.some((r) => r.errs.length === 0);
    if (!matched) {
      branchResults.sort((a, b) => {
        if (b.discScore !== a.discScore) return b.discScore - a.discScore;
        return a.errs.length - b.errs.length;
      });
      out.push(...branchResults[0]!.errs);
    }
  }
}

/**
 * Validates any value against a Texther JSON Schema subset definition.
 * Returns `ok(true)` or `err(ValidationError[])` with path-specific diagnostics.
 */
export function validateAgainstSchema(
  value: unknown,
  schema: JsonSchema,
  rootPath = '$',
): Result<true, ValidationError[]> {
  const errors: ValidationError[] = [];
  validateNode(value, schema, rootPath, errors);
  if (errors.length > 0) {
    return err(errors);
  }
  return ok(true);
}

/**
 * Validates MCP `tools/call` arguments against the registered tool's `inputSchema`.
 */
export function validateToolInput(
  toolName: string,
  input: unknown,
): Result<Record<string, unknown>, ValidationError[]> {
  const tool = getMcpTool(toolName);
  if (!tool) {
    return err([{ path: '$', message: `Unknown MCP tool "${toolName}"` }]);
  }
  const normalized = input === undefined ? {} : input;
  const res = validateAgainstSchema(normalized, tool.inputSchema, '$');
  if (!res.ok) return res;
  if (!isPlainObject(normalized)) {
    return err([{ path: '$', message: 'Tool arguments must be an object' }]);
  }
  return ok(normalized);
}

export function formatValidationErrors(errors: readonly ValidationError[]): string {
  return errors.map((e) => `${e.path}: ${e.message}`).join('; ');
}
