import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function normalizeLf(text) {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function strictJsonError(state) {
  return new Error(`${state.errorLabel} ${state.rel}`);
}

function skipStrictJsonWhitespace(state) {
  while (state.index < state.text.length && ' \t\n\r'.includes(state.text[state.index])) state.index += 1;
}

function parseStrictJsonString(state) {
  const text = state.text;
  if (text[state.index] !== '"') throw strictJsonError(state);
  state.index += 1;
  const chunks = [];
  let chunkStart = state.index;
  while (state.index < text.length) {
    const code = text.charCodeAt(state.index);
    if (code === 0x22) {
      if (state.index > chunkStart) chunks.push(text.slice(chunkStart, state.index));
      state.index += 1;
      return chunks.length === 1 ? chunks[0] : chunks.join('');
    }
    if (code === 0x5c) {
      if (state.index > chunkStart) chunks.push(text.slice(chunkStart, state.index));
      state.index += 1;
      if (state.index >= text.length) throw strictJsonError(state);
      const escape = text[state.index];
      state.index += 1;
      if (escape === '"' || escape === '\\' || escape === '/') chunks.push(escape);
      else if (escape === 'b') chunks.push('\b');
      else if (escape === 'f') chunks.push('\f');
      else if (escape === 'n') chunks.push('\n');
      else if (escape === 'r') chunks.push('\r');
      else if (escape === 't') chunks.push('\t');
      else if (escape === 'u') {
        const hex = text.slice(state.index, state.index + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw strictJsonError(state);
        const unit = Number.parseInt(hex, 16);
        state.index += 4;
        if (unit >= 0xd800 && unit <= 0xdbff) {
          if (text[state.index] !== '\\' || text[state.index + 1] !== 'u') throw strictJsonError(state);
          const lowHex = text.slice(state.index + 2, state.index + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(lowHex)) throw strictJsonError(state);
          const lowUnit = Number.parseInt(lowHex, 16);
          if (lowUnit < 0xdc00 || lowUnit > 0xdfff) throw strictJsonError(state);
          chunks.push(String.fromCharCode(unit, lowUnit));
          state.index += 6;
        } else if (unit >= 0xdc00 && unit <= 0xdfff) {
          throw strictJsonError(state);
        } else {
          chunks.push(String.fromCharCode(unit));
        }
      } else throw strictJsonError(state);
      chunkStart = state.index;
      continue;
    }
    if (code < 0x20) throw strictJsonError(state);
    state.index += 1;
  }
  throw strictJsonError(state);
}

const STRICT_INTEGER_NUMBER = /-?(?:0|[1-9][0-9]*)/y;
const STRICT_FLOAT_NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

function parseStrictJsonNumber(state) {
  const pattern = state.allowFloats ? STRICT_FLOAT_NUMBER : STRICT_INTEGER_NUMBER;
  pattern.lastIndex = state.index;
  const match = pattern.exec(state.text);
  if (match === null) throw strictJsonError(state);
  state.index += match[0].length;
  if (state.index < state.text.length && /[0-9.eE+-]/.test(state.text[state.index])) throw strictJsonError(state);
  const value = Number(match[0]);
  if (state.allowFloats) {
    if (!Number.isFinite(value)) throw strictJsonError(state);
    return value;
  }
  if (!Number.isSafeInteger(value)) throw strictJsonError(state);
  return value;
}

function parseStrictJsonValue(state) {
  skipStrictJsonWhitespace(state);
  const char = state.text[state.index];
  if (char === '"') return parseStrictJsonString(state);
  if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) return parseStrictJsonNumber(state);
  if (state.text.startsWith('true', state.index)) { state.index += 4; return true; }
  if (state.text.startsWith('false', state.index)) { state.index += 5; return false; }
  if (state.text.startsWith('null', state.index)) { state.index += 4; return null; }
  if (char === '[') {
    state.index += 1;
    const items = [];
    skipStrictJsonWhitespace(state);
    if (state.text[state.index] === ']') { state.index += 1; return items; }
    for (;;) {
      items.push(parseStrictJsonValue(state));
      skipStrictJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === ']') { state.index += 1; return items; }
      throw strictJsonError(state);
    }
  }
  if (char === '{') {
    state.index += 1;
    const result = {};
    skipStrictJsonWhitespace(state);
    if (state.text[state.index] === '}') { state.index += 1; return result; }
    for (;;) {
      skipStrictJsonWhitespace(state);
      const key = parseStrictJsonString(state);
      if (Object.hasOwn(result, key)) throw strictJsonError(state);
      skipStrictJsonWhitespace(state);
      if (state.text[state.index] !== ':') throw strictJsonError(state);
      state.index += 1;
      const value = parseStrictJsonValue(state);
      Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
      skipStrictJsonWhitespace(state);
      if (state.text[state.index] === ',') { state.index += 1; continue; }
      if (state.text[state.index] === '}') { state.index += 1; return result; }
      throw strictJsonError(state);
    }
  }
  throw strictJsonError(state);
}

export function parseStrictJson(text, rel = 'json', options = 'port parity') {
  let allowFloats = false;
  let errorLabel = 'port parity invalid JSON';
  if (typeof options === 'string') {
    errorLabel = options.includes('invalid JSON') ? options : `${options} invalid JSON`;
  } else if (options !== null && typeof options === 'object') {
    allowFloats = options.allowFloats === true;
    if (typeof options.errorLabel === 'string') errorLabel = options.errorLabel;
    else if (typeof options.errorPrefix === 'string') errorLabel = `${options.errorPrefix} invalid JSON`;
  }
  const state = { text, rel, errorLabel, allowFloats, index: 0 };
  const value = parseStrictJsonValue(state);
  skipStrictJsonWhitespace(state);
  if (state.index !== text.length) throw strictJsonError(state);
  return value;
}

function quoteCanonical(value) {
  let output = '"';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    const code = value.charCodeAt(index);
    if (char === '"') output += '\\"';
    else if (char === '\\') output += '\\\\';
    else if (code < 0x20 || code >= 0x7f) output += `\\u${code.toString(16).padStart(4, '0')}`;
    else output += char;
  }
  return `${output}"`;
}

export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`canonical JSON requires safe integer, got ${value}`);
    return String(value);
  }
  if (typeof value === 'string') return quoteCanonical(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value !== 'object') throw new Error(`canonical JSON unsupported value ${typeof value}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error('canonical JSON unsupported object');
  const keys = Object.keys(value).sort();
  const entries = keys.map((key) => `${quoteCanonical(key)}:${canonicalJson(value[key])}`);
  return `{${entries.join(',')}}`;
}
