/**
 * Pure-offline deterministic utility tools for AEH (zero outbound network calls).
 */

const MAX_REF_DEPTH = 24;
const MAX_JSON_DEPTH = 64;
const MAX_JSONL_LINES = 10_000;
const DEFAULT_MAX_JSONL_ERRORS = 100;
const MAX_JSONL_ERRORS_CAP = 1_000;
const NUM_STICKY_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const HEX_4_RE = /^[0-9a-fA-F]{4}$/;

class StrictJsonError extends Error {
  constructor({ errorCode, message, position, line, column, path, hint }) {
    super(message);
    this.errorCode = errorCode;
    this.position = position;
    this.line = line;
    this.column = column;
    this.path = path;
    this.hint = hint;
  }
}

function scanJsonStrict(raw) {
  let i = 0;
  let line = 1;
  let col = 1;

  const fail = (errorCode, message, hint, path = '#') => {
    throw new StrictJsonError({ errorCode, message, position: i, line, column: col, path, hint });
  };

  const step = (count = 1) => {
    for (let k = 0; k < count; k += 1) {
      if (raw[i] === '\n') {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };

  const skipWs = () => {
    while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\n' || raw[i] === '\r')) {
      step(1);
    }
  };

  const parseString = (path) => {
    const start = i;
    const startLine = line;
    const startCol = col;
    step(1); // opening quote

    while (i < raw.length) {
      const ch = raw[i];
      if (ch === '"') {
        step(1);
        return JSON.parse(raw.slice(start, i));
      }
      if (ch === '\\') {
        step(1);
        if (i >= raw.length) break;
        const esc = raw[i];
        if ('"\\/bfnrt'.includes(esc)) {
          step(1);
        } else if (esc === 'u') {
          step(1);
          if (!HEX_4_RE.test(raw.slice(i, i + 4))) {
            fail('INVALID_JSON_SYNTAX', `Invalid \\uXXXX escape at line ${line}, column ${col}.`, 'Use 4 hex digits after \\u.', path);
          }
          step(4);
        } else {
          fail('INVALID_JSON_SYNTAX', `Invalid escape "\\${esc}" at line ${line}, column ${col}.`, 'Escape backslashes as \\\\.', path);
        }
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) {
        fail('INVALID_JSON_SYNTAX', `Unescaped control character in string at line ${line}, column ${col}.`, 'Escape newlines as \\n.', path);
      }
      step(1);
    }

    throw new StrictJsonError({
      errorCode: 'INVALID_JSON_SYNTAX',
      message: `Unterminated string starting at line ${startLine}, column ${startCol}.`,
      position: start,
      line: startLine,
      column: startCol,
      path,
      hint: 'Add closing double quote (").',
    });
  };

  const parseValue = (path, depth) => {
    if (depth > MAX_JSON_DEPTH) {
      fail('MAX_JSON_DEPTH_EXCEEDED', `Maximum JSON nesting depth (${MAX_JSON_DEPTH}) exceeded.`, 'Flatten deeply nested objects or arrays.', path);
    }
    skipWs();
    if (i >= raw.length) {
      fail('INVALID_JSON_SYNTAX', `Unexpected end of JSON input at line ${line}, column ${col}.`, 'Complete the truncated JSON value.', path);
    }

    const ch = raw[i];
    if (ch === '"') return parseString(path);

    if (ch === '{') {
      step(1);
      skipWs();
      if (raw[i] === '}') {
        step(1);
        return;
      }
      const seen = new Set();
      while (true) {
        skipWs();
        if (raw[i] === '}') {
          fail('INVALID_JSON_SYNTAX', `Trailing comma before '}' at line ${line}, column ${col}.`, "Remove the trailing comma before '}'.", path);
        }
        if (raw[i] !== '"') {
          fail('INVALID_JSON_SYNTAX', `Expected double-quoted property name at line ${line}, column ${col}.`, 'Wrap object property names in double quotes (").', path);
        }
        const keyPos = { pos: i, line, col };
        const key = parseString(path);
        const keyPath = `${path}/${key}`;
        if (seen.has(key)) {
          throw new StrictJsonError({
            errorCode: 'DUPLICATE_JSON_KEY',
            message: `Duplicate object key "${key}" at ${keyPath} (line ${keyPos.line}, column ${keyPos.col}).`,
            position: keyPos.pos,
            line: keyPos.line,
            column: keyPos.col,
            path: keyPath,
            hint: 'Remove or rename the duplicate key to avoid silent data loss.',
          });
        }
        seen.add(key);
        skipWs();
        if (raw[i] !== ':') {
          fail('INVALID_JSON_SYNTAX', `Expected ':' after property name "${key}" at line ${line}, column ${col}.`, "Add ':' between key and value.", keyPath);
        }
        step(1);
        parseValue(keyPath, depth + 1);
        skipWs();
        if (raw[i] === ',') {
          step(1);
          skipWs();
          if (raw[i] === '}') {
            fail('INVALID_JSON_SYNTAX', `Trailing comma before '}' at line ${line}, column ${col}.`, "Remove the trailing comma before '}'.", path);
          }
          continue;
        }
        if (raw[i] === '}') {
          step(1);
          return;
        }
        fail('INVALID_JSON_SYNTAX', `Expected ',' or '}' at line ${line}, column ${col}.`, "Separate object entries with ',' and close with '}'.", path);
      }
    }

    if (ch === '[') {
      step(1);
      skipWs();
      if (raw[i] === ']') {
        step(1);
        return;
      }
      let idx = 0;
      while (true) {
        parseValue(`${path}/${idx}`, depth + 1);
        idx += 1;
        skipWs();
        if (raw[i] === ',') {
          step(1);
          skipWs();
          if (raw[i] === ']') {
            fail('INVALID_JSON_SYNTAX', `Trailing comma before ']' at line ${line}, column ${col}.`, "Remove the trailing comma before ']'.", path);
          }
          continue;
        }
        if (raw[i] === ']') {
          step(1);
          return;
        }
        fail('INVALID_JSON_SYNTAX', `Expected ',' or ']' at line ${line}, column ${col}.`, "Separate array items with ',' and close with ']'.", path);
      }
    }

    if (raw.startsWith('true', i)) { step(4); return; }
    if (raw.startsWith('false', i)) { step(5); return; }
    if (raw.startsWith('null', i)) { step(4); return; }

    NUM_STICKY_RE.lastIndex = i;
    const numMatch = NUM_STICKY_RE.exec(raw);
    if (numMatch) {
      step(numMatch[0].length);
      return;
    }

    fail('INVALID_JSON_SYNTAX', `Unexpected token '${raw[i]}' at line ${line}, column ${col}.`, 'Check for unquoted strings, single quotes, or stray characters.', path);
  };

  parseValue('#', 0);
  skipWs();
  if (i < raw.length) {
    fail('INVALID_JSON_SYNTAX', `Unexpected trailing content at line ${line}, column ${col}.`, 'Remove extra characters after the root JSON value.');
  }
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

function evaluateJsonStrict(raw) {
  try {
    scanJsonStrict(raw);
    const parsed = JSON.parse(raw);
    return { ok: true, parsed };
  } catch (err) {
    if (err instanceof StrictJsonError) {
      return {
        ok: false,
        errorCode: err.errorCode,
        path: err.path,
        line: err.line,
        column: err.column,
        position: err.position,
        message: err.message,
        hint: err.hint,
      };
    }
    return {
      ok: false,
      errorCode: 'INVALID_JSON_SYNTAX',
      line: 1,
      column: 1,
      position: 0,
      message: err.message,
    };
  }
}

export function jsonCheck(text) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw.trim()) {
    return {
      valid: false,
      networkPolicy: 'pure-offline',
      errorCode: 'EMPTY_JSON_INPUT',
      line: 1,
      column: 1,
      position: 0,
      message: 'Input text must be a non-empty JSON string.',
      example: '{"key": "value"}',
    };
  }
  const evaluated = evaluateJsonStrict(raw);
  if (!evaluated.ok) {
    return {
      valid: false,
      networkPolicy: 'pure-offline',
      errorCode: evaluated.errorCode,
      ...(evaluated.path ? { path: evaluated.path } : {}),
      line: evaluated.line,
      column: evaluated.column,
      position: evaluated.position,
      message: evaluated.message,
      ...(evaluated.hint ? { hint: evaluated.hint } : {}),
      example: '{"key": "value"}',
    };
  }
  const { parsed } = evaluated;
  const normalized = JSON.stringify(canonicalize(parsed));
  return {
    valid: true,
    networkPolicy: 'pure-offline',
    canonical: true,
    rootType: Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed,
    byteSavings: Math.max(0, raw.length - normalized.length),
    normalized,
  };
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    return a.length === b.length && a.every((item, idx) => deepEqual(item, b[idx]));
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length && keysA.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

function matchesSingleType(value, typeName) {
  if (typeName === 'string') return typeof value === 'string';
  if (typeName === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (typeName === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (typeName === 'boolean') return typeof value === 'boolean';
  if (typeName === 'null') return value === null;
  if (typeName === 'array') return Array.isArray(value);
  if (typeName === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value);
  return false;
}

function resolveLocalRef(rootSchema, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#')) {
    return { ok: false, code: 'REMOTE_REF_REJECTED', message: `Remote or non-local $ref "${ref}" is blocked in pure-offline mode.` };
  }
  if (ref === '#') return { ok: true, target: rootSchema };
  if (!ref.startsWith('#/')) {
    return { ok: false, code: 'INVALID_REF', message: `Unsupported $ref format "${ref}". Use "#/..." JSON Pointer.` };
  }
  const tokens = ref
    .slice(2)
    .split('/')
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current = rootSchema;
  for (const token of tokens) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, token)) {
      return { ok: false, code: 'UNRESOLVED_REF', message: `Local $ref "${ref}" could not be resolved.` };
    }
    current = current[token];
  }
  return { ok: true, target: current };
}

function validateAgainstSchema(rootSchema, schema, value, path, errors, activeRefs, depth) {
  if (depth > MAX_REF_DEPTH) {
    errors.push({ path, keyword: '$ref', message: `Maximum schema nesting/ref depth (${MAX_REF_DEPTH}) exceeded.` });
    return;
  }
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    errors.push({ path, keyword: 'schema', message: 'Schema node must be an object.' });
    return;
  }

  if (Object.hasOwn(schema, '$ref')) {
    const ref = schema.$ref;
    if (activeRefs.has(ref)) {
      errors.push({ path, keyword: '$ref', message: `Circular $ref detected for "${ref}".` });
      return;
    }
    const resolved = resolveLocalRef(rootSchema, ref);
    if (!resolved.ok) {
      errors.push({ path, keyword: '$ref', message: `${resolved.code}: ${resolved.message}` });
      return;
    }
    const nextRefs = new Set(activeRefs);
    nextRefs.add(ref);
    validateAgainstSchema(rootSchema, resolved.target, value, path, errors, nextRefs, depth + 1);
  }

  if (Object.hasOwn(schema, 'type')) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesSingleType(value, t))) {
      errors.push({ path, keyword: 'type', message: `Expected type ${allowed.join(' | ')}.` });
      return;
    }
  }

  if (Object.hasOwn(schema, 'const') && !deepEqual(value, schema.const)) {
    errors.push({ path, keyword: 'const', message: `Value must equal ${JSON.stringify(schema.const)}.` });
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((item) => deepEqual(value, item))) {
    errors.push({ path, keyword: 'enum', message: `Value must be one of ${JSON.stringify(schema.enum)}.` });
  }

  if (typeof value === 'string') {
    const len = [...value].length;
    if (typeof schema.minLength === 'number' && len < schema.minLength) {
      errors.push({ path, keyword: 'minLength', message: `String length must be >= ${schema.minLength}.` });
    }
    if (typeof schema.maxLength === 'number' && len > schema.maxLength) {
      errors.push({ path, keyword: 'maxLength', message: `String length must be <= ${schema.maxLength}.` });
    }
  }

  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(value, reqKey)) {
          errors.push({ path: `${path}/${reqKey}`, keyword: 'required', message: `Missing required property "${reqKey}".` });
        }
      }
    }

    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (Object.hasOwn(value, key)) {
        validateAgainstSchema(rootSchema, propSchema, value[key], `${path}/${key}`, errors, activeRefs, depth + 1);
      }
    }

    if (Object.hasOwn(schema, 'additionalProperties')) {
      for (const key of Object.keys(value)) {
        if (Object.hasOwn(props, key)) continue;
        if (schema.additionalProperties === false) {
          errors.push({ path: `${path}/${key}`, keyword: 'additionalProperties', message: `Unexpected property "${key}".` });
        } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
          validateAgainstSchema(
            rootSchema,
            schema.additionalProperties,
            value[key],
            `${path}/${key}`,
            errors,
            activeRefs,
            depth + 1
          );
        }
      }
    }
  }

  if (Array.isArray(value) && schema.items && typeof schema.items === 'object') {
    value.forEach((item, idx) => {
      validateAgainstSchema(rootSchema, schema.items, item, `${path}/${idx}`, errors, activeRefs, depth + 1);
    });
  }
}

/**
 * Pure-offline JSON Schema validator supporting Draft 2020-12 core keywords
 * and local-only $ref with cycle & depth protection.
 */
export function schemaCheck({ schema, instance }) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return {
      valid: false,
      networkPolicy: 'pure-offline',
      errors: [{ path: '#', keyword: 'schema', message: 'schema must be a JSON Schema object.' }],
    };
  }
  const errors = [];
  validateAgainstSchema(schema, schema, instance, '#', errors, new Set(), 0);
  return {
    valid: errors.length === 0,
    networkPolicy: 'pure-offline',
    errors,
  };
}

/**
 * Pure-offline RFC-4180 CSV parser converting CSV text to JSON objects or arrays.
 */
export function csvToJson(csv, options = {}) {
  if (typeof csv !== 'string' || csv.trim().length === 0) {
    return {
      ok: false,
      networkPolicy: 'pure-offline',
      errorCode: 'EMPTY_CSV_INPUT',
      message: 'csv must be a non-empty string.',
    };
  }

  const delimiter = typeof options.delimiter === 'string' && options.delimiter.length === 1 ? options.delimiter : ',';
  const hasHeader = options.hasHeader !== false;

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csv.length; i += 1) {
    const ch = csv[i];
    const next = csv[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length > 0) {
        return {
          ok: false,
          networkPolicy: 'pure-offline',
          errorCode: 'MALFORMED_CSV_QUOTE',
          message: `Unexpected quote inside unquoted field at character ${i}.`,
        };
      }
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(field);
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    return {
      ok: false,
      networkPolicy: 'pure-offline',
      errorCode: 'UNCLOSED_CSV_QUOTE',
      message: 'CSV input ended with an unclosed quote.',
    };
  }

  row.push(field);
  if (row.length > 1 || row[0] !== '') rows.push(row);

  if (!hasHeader) {
    return { ok: true, networkPolicy: 'pure-offline', columns: [], rowCount: rows.length, rows };
  }

  const headers = rows[0].map((h) => h.trim());
  const records = rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h || `col_${idx + 1}`] = r[idx] ?? '';
    });
    return obj;
  });

  return {
    ok: true,
    networkPolicy: 'pure-offline',
    columns: headers,
    rowCount: records.length,
    rows: records,
  };
}

function parseCronField(fieldStr, min, max) {
  const allowed = new Set();
  for (const part of fieldStr.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) return null;

    const [rangePart, stepPart] = trimmed.split('/');
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;

    let start;
    let end;
    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) return null;
      start = a;
      end = b;
    } else {
      const n = Number(rangePart);
      if (!Number.isInteger(n) || n < min || n > max) return null;
      start = n;
      end = stepPart !== undefined ? max : n;
    }

    for (let v = start; v <= end; v += step) {
      allowed.add(v);
    }
  }
  return allowed.size > 0 ? allowed : null;
}

/**
 * Pure-offline DST-safe timezone converter and 5-field UTC cron next-run calculator.
 */
export function timeCron(params = {}) {
  const mode = params.mode || 'convert';
  const baseDate = params.timestamp ? new Date(params.timestamp) : new Date();
  if (Number.isNaN(baseDate.getTime())) {
    return {
      ok: false,
      networkPolicy: 'pure-offline',
      errorCode: 'INVALID_TIMESTAMP',
      message: 'timestamp must be a valid ISO-8601 date string.',
    };
  }

  if (mode === 'convert') {
    const timeZone = typeof params.timeZone === 'string' && params.timeZone.trim() ? params.timeZone.trim() : 'UTC';
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
        timeZoneName: 'shortOffset',
      });
      const parts = Object.fromEntries(formatter.formatToParts(baseDate).map((p) => [p.type, p.value]));
      return {
        ok: true,
        networkPolicy: 'pure-offline',
        mode: 'convert',
        utc: baseDate.toISOString(),
        timeZone,
        formatted: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`,
        offset: parts.timeZoneName || 'UTC',
      };
    } catch {
      return {
        ok: false,
        networkPolicy: 'pure-offline',
        errorCode: 'INVALID_TIMEZONE',
        message: `Unknown IANA timeZone "${timeZone}". Example: "America/New_York" or "Asia/Kolkata".`,
      };
    }
  }

  if (mode === 'cron') {
    const expr = typeof params.expression === 'string' ? params.expression.trim() : '';
    const fields = expr.split(/\s+/);
    if (fields.length !== 5) {
      return {
        ok: false,
        networkPolicy: 'pure-offline',
        errorCode: 'INVALID_CRON_EXPRESSION',
        message: 'Cron expression must have 5 space-separated fields: "min hour dom month dow".',
      };
    }

    const mins = parseCronField(fields[0], 0, 59);
    const hours = parseCronField(fields[1], 0, 23);
    const doms = parseCronField(fields[2], 1, 31);
    const months = parseCronField(fields[3], 1, 12);
    const rawDows = parseCronField(fields[4], 0, 7);
    if (!mins || !hours || !doms || !months || !rawDows) {
      return {
        ok: false,
        networkPolicy: 'pure-offline',
        errorCode: 'INVALID_CRON_FIELD',
        message: 'One or more cron fields contain invalid numbers or ranges.',
      };
    }
    const dows = new Set([...rawDows].map((d) => (d === 7 ? 0 : d)));
    const domWildcard = fields[2] === '*';
    const dowWildcard = fields[4] === '*';

    const count = Math.min(Math.max(Number(params.count || 5), 1), 10);
    const nextRuns = [];
    // Advance at least 1 minute past baseDate, aligned to :00 seconds.
    const cursor = new Date(baseDate.getTime());
    cursor.setUTCSeconds(0, 0);
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

    const maxDate = baseDate.getTime() + 366 * 24 * 60 * 60 * 1000;
    let guard = 0;

    while (nextRuns.length < count && cursor.getTime() <= maxDate && guard < 10_000) {
      guard += 1;
      const m = cursor.getUTCMonth() + 1;
      const d = cursor.getUTCDate();
      const dow = cursor.getUTCDay();
      const h = cursor.getUTCHours();
      const min = cursor.getUTCMinutes();

      if (!months.has(m)) {
        cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
        cursor.setUTCHours(0, 0, 0, 0);
        continue;
      }

      const domOk = doms.has(d);
      const dowOk = dows.has(dow);
      const dayMatches = domWildcard && dowWildcard ? true : domWildcard ? dowOk : dowWildcard ? domOk : domOk || dowOk;
      if (!dayMatches) {
        cursor.setUTCDate(cursor.getUTCDate() + 1);
        cursor.setUTCHours(0, 0, 0, 0);
        continue;
      }

      if (!hours.has(h)) {
        cursor.setUTCHours(cursor.getUTCHours() + 1, 0, 0, 0);
        continue;
      }

      if (mins.has(min)) {
        nextRuns.push(cursor.toISOString());
      }
      cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
    }

    return {
      ok: true,
      networkPolicy: 'pure-offline',
      mode: 'cron',
      expression: expr,
      fromUtc: baseDate.toISOString(),
      nextRunsUtc: nextRuns,
    };
  }

  return {
    ok: false,
    networkPolicy: 'pure-offline',
    errorCode: 'INVALID_TIME_CRON_MODE',
    message: 'mode must be "convert" or "cron".',
  };
}

/**
 * Pure-offline JSON Lines (JSONL / NDJSON) batch validator and record extractor.
 * @param {string} text
 * @param {{ includeValidRecords?: boolean, schema?: object, maxErrors?: number }} [options]
 */
export function jsonlCheck(text, options = {}) {
  if (typeof text !== 'string' || !text.trim()) {
    return {
      ok: false,
      networkPolicy: 'pure-offline',
      errorCode: 'EMPTY_JSONL_INPUT',
      message: 'Input text must be a non-empty JSONL string.',
      example: '{"id":1}\n{"id":2}',
    };
  }

  const hasSchema = options?.schema !== undefined;
  if (hasSchema) {
    if (typeof options.schema !== 'object' || options.schema === null || Array.isArray(options.schema)) {
      return {
        ok: false,
        networkPolicy: 'pure-offline',
        errorCode: 'INVALID_SCHEMA',
        message: 'options.schema must be a JSON Schema object.',
      };
    }
    const probe = schemaCheck({ schema: options.schema, instance: {} });
    const fatalSchemaErr = probe.errors.find((e) => e.message.includes('REMOTE_REF_REJECTED') || e.message.includes('Circular $ref'));
    if (fatalSchemaErr) {
      return {
        ok: false,
        networkPolicy: 'pure-offline',
        errorCode: fatalSchemaErr.message.includes('REMOTE_REF_REJECTED') ? 'REMOTE_REF_REJECTED' : 'INVALID_SCHEMA',
        message: fatalSchemaErr.message,
      };
    }
  }

  // Strip a single trailing newline (LF or CRLF) so POSIX-terminated JSONL doesn't create a phantom blank line.
  const normalizedInput = text.replace(/\r?\n$/, '');
  const lines = normalizedInput.split(/\r?\n/);

  if (lines.length > MAX_JSONL_LINES) {
    return {
      ok: false,
      networkPolicy: 'pure-offline',
      errorCode: 'JSONL_LINE_LIMIT_EXCEEDED',
      maxLines: MAX_JSONL_LINES,
      totalLines: lines.length,
      message: `Input contains ${lines.length} lines, exceeding the ${MAX_JSONL_LINES}-line limit.`,
    };
  }

  const includeValidRecords = Boolean(options?.includeValidRecords);
  const rawMaxErrors = Number(options?.maxErrors);
  const maxErrors = Number.isInteger(rawMaxErrors)
    ? Math.min(Math.max(rawMaxErrors, 1), MAX_JSONL_ERRORS_CAP)
    : DEFAULT_MAX_JSONL_ERRORS;

  let validCount = 0;
  let invalidCount = 0;
  let blankCount = 0;
  let errorsTruncated = false;
  const errors = [];
  const validRecords = includeValidRecords ? [] : null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineText = lines[idx];
    const lineNumber = idx + 1;

    if (!lineText.trim()) {
      blankCount += 1;
      continue;
    }

    const evaluated = evaluateJsonStrict(lineText);
    if (!evaluated.ok) {
      invalidCount += 1;
      if (errors.length < maxErrors) {
        errors.push({
          line: lineNumber,
          column: evaluated.column,
          errorCode: evaluated.errorCode,
          ...(evaluated.path ? { path: evaluated.path } : {}),
          message: evaluated.message,
          ...(evaluated.hint ? { hint: evaluated.hint } : {}),
        });
      } else {
        errorsTruncated = true;
      }
      continue;
    }

    if (hasSchema) {
      const schemaRes = schemaCheck({ schema: options.schema, instance: evaluated.parsed });
      if (!schemaRes.valid) {
        invalidCount += 1;
        if (errors.length < maxErrors) {
          errors.push({
            line: lineNumber,
            column: 1,
            errorCode: 'SCHEMA_VALIDATION_FAILED',
            path: schemaRes.errors[0]?.path || '#',
            message: schemaRes.errors[0]?.message || 'Record failed JSON Schema validation.',
            schemaErrors: schemaRes.errors,
          });
        } else {
          errorsTruncated = true;
        }
        continue;
      }
    }

    validCount += 1;
    if (validRecords) {
      validRecords.push(evaluated.parsed);
    }
  }

  return {
    ok: true,
    networkPolicy: 'pure-offline',
    allValid: invalidCount === 0,
    totalLines: lines.length,
    recordCount: validCount + invalidCount,
    validCount,
    invalidCount,
    blankCount,
    errors,
    ...(errorsTruncated ? { errorsTruncated: true } : {}),
    ...(validRecords ? { validRecords } : {}),
  };
}
