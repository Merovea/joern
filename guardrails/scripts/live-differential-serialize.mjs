import { canonicalJson, normalizeLf, sha256Bytes } from './lib.mjs';
import { isSafeRelativePath } from './check-port-parity.mjs';
import { normalizeGraphProperties, normalizeEdgeProperty, sortedCountMap, isPlainObject, nodeMaxSafe } from './live-differential-normalize.mjs';

function validateSerializationFiles(files) {
  if (!Array.isArray(files)) throw new Error('serialization files invalid');
  const seen = new Set();
  const seenFold = new Set();
  const validated = [];
  for (const file of files) {
    if (!isPlainObject(file) || typeof file.path !== 'string' || typeof file.content !== 'string') {
      throw new Error('serialization file invalid');
    }
    if (!isSafeRelativePath(file.path)) throw new Error('serialization path invalid');
    if (seen.has(file.path) || seenFold.has(file.path.toLowerCase())) throw new Error('serialization duplicate file');
    seen.add(file.path);
    seenFold.add(file.path.toLowerCase());
    validated.push(file);
  }
  return [...validated].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

function normalizeGenericGraph(rawNodes, rawEdges, schema) {
  const nodeTypes = new Set(schema.nodeTypes ?? []);
  const edgeTypes = new Set(schema.edgeTypes ?? []);
  const keyByRaw = new Map();
  const nodes = [];
  for (const raw of rawNodes) {
    if (!nodeTypes.has(raw.label) || keyByRaw.has(raw.id)) throw new Error('serialization invalid node');
    const properties = normalizeGraphProperties(raw.label, raw.properties, schema);
    const payload = { label: raw.label, properties };
    nodes.push({
      record: { key: sha256Bytes(Buffer.from(canonicalJson(payload), 'utf8')), label: raw.label, properties },
      text: canonicalJson(payload)
    });
    keyByRaw.set(raw.id, nodes[nodes.length - 1].record.key);
  }
  const edges = [];
  for (const raw of rawEdges) {
    if (!edgeTypes.has(raw.label)) throw new Error('serialization invalid edge');
    if (!keyByRaw.has(raw.srcId) || !keyByRaw.has(raw.dstId)) throw new Error('serialization missing endpoint');
    const property = normalizeEdgeProperty(raw.label, raw.propertyName ?? raw.label, raw.property, schema);
    const record = {
      dst: keyByRaw.get(raw.dstId),
      label: raw.label,
      property,
      src: keyByRaw.get(raw.srcId)
    };
    edges.push({ record, text: canonicalJson(record) });
  }
  nodes.sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0));
  edges.sort((left, right) => (left.text < right.text ? -1 : left.text > right.text ? 1 : 0));
  const nodeCounts = {};
  for (const node of nodes) nodeCounts[node.record.label] = (nodeCounts[node.record.label] ?? 0) + 1;
  const edgeCounts = {};
  for (const edge of edges) edgeCounts[edge.record.label] = (edgeCounts[edge.record.label] ?? 0) + 1;
  return {
    nodes: nodes.map((node) => node.record),
    edges: edges.map((edge) => edge.record),
    nodeCounts: sortedCountMap(nodeCounts),
    edgeCounts: sortedCountMap(edgeCounts)
  };
}

function decodeXmlEntities(text) {
  let output = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char !== '&') {
      output += char;
      continue;
    }
    const end = text.indexOf(';', index + 1);
    if (end === -1) throw new Error('graphml invalid entity');
    const entity = text.slice(index + 1, end);
    let replacement;
    if (entity === 'lt') replacement = '<';
    else if (entity === 'gt') replacement = '>';
    else if (entity === 'amp') replacement = '&';
    else if (entity === 'quot') replacement = '"';
    else if (entity === 'apos') replacement = "'";
    else if (/^#x[0-9a-fA-F]+$/.test(entity)) replacement = String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    else if (/^#[0-9]+$/.test(entity)) replacement = String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    else throw new Error('graphml invalid entity');
    if (replacement === undefined || replacement.codePointAt(0) > 0x10ffff) throw new Error('graphml invalid entity');
    output += replacement;
    index = end;
  }
  return output;
}

function findTagEnd(text, start) {
  let quote = null;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return index;
  }
  return -1;
}

function parseXmlAttributes(source) {
  const attrs = {};
  let index = 0;
  while (index < source.length) {
    while (index < source.length && /\s/.test(source[index])) index += 1;
    if (index >= source.length) break;
    const nameMatch = /^[A-Za-z_][\w:.-]*/.exec(source.slice(index));
    if (nameMatch === null) throw new Error('graphml invalid attribute');
    const name = nameMatch[0];
    index += name.length;
    while (index < source.length && /\s/.test(source[index])) index += 1;
    if (source[index] !== '=') throw new Error('graphml invalid attribute');
    index += 1;
    while (index < source.length && /\s/.test(source[index])) index += 1;
    const quote = source[index];
    if (quote !== '"' && quote !== "'") throw new Error('graphml invalid attribute');
    const end = source.indexOf(quote, index + 1);
    if (end === -1) throw new Error('graphml invalid attribute');
    if (Object.hasOwn(attrs, name)) throw new Error('graphml duplicate attribute');
    attrs[name] = decodeXmlEntities(source.slice(index + 1, end));
    index = end + 1;
  }
  return attrs;
}

function localName(name) {
  const separator = name.indexOf(':');
  return separator === -1 ? name : name.slice(separator + 1);
}

function parseXmlTree(xml) {
  const text = xml.replace(/^\uFEFF/, '');
  const stack = [];
  let root = null;
  let index = 0;
  while (index < text.length) {
    if (text[index] !== '<') {
      const next = text.indexOf('<', index);
      const end = next === -1 ? text.length : next;
      const chunk = text.slice(index, end);
      if (stack.length === 0) {
        if (chunk.trim() !== '') throw new Error('graphml invalid text');
      } else stack[stack.length - 1].text += chunk;
      index = end;
      continue;
    }
    if (text.startsWith('<?', index)) {
      const end = text.indexOf('?>', index + 2);
      if (end === -1) throw new Error('graphml invalid processing instruction');
      index = end + 2;
      continue;
    }
    if (text.startsWith('<!--', index)) {
      const end = text.indexOf('-->', index + 4);
      if (end === -1) throw new Error('graphml invalid comment');
      index = end + 3;
      continue;
    }
    const end = findTagEnd(text, index + 1);
    if (end === -1) throw new Error('graphml invalid tag');
    let content = text.slice(index + 1, end).trim();
    if (content === '' || content.startsWith('!')) throw new Error('graphml invalid tag');
    let closing = false;
    if (content.startsWith('/')) {
      closing = true;
      content = content.slice(1).trim();
    }
    let selfClosing = false;
    if (!closing && content.endsWith('/')) {
      selfClosing = true;
      content = content.slice(0, -1).trim();
    }
    const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(content);
    if (nameMatch === null) throw new Error('graphml invalid tag');
    const tagName = nameMatch[0];
    if (tagName !== content.slice(0, tagName.length)) throw new Error('graphml invalid tag');
    const attrs = parseXmlAttributes(content.slice(tagName.length));
    index = end + 1;
    if (closing) {
      if (selfClosing || stack.length === 0) throw new Error('graphml mismatch');
      const open = stack.pop();
      if (open.name !== tagName) throw new Error('graphml mismatch');
      continue;
    }
    const node = { name: localName(tagName), attrs, children: [], text: '' };
    if (stack.length === 0) {
      if (root !== null) throw new Error('graphml multiple roots');
      root = node;
    } else stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (root === null || stack.length > 0) throw new Error('graphml invalid document');
  return root;
}

function graphmlScalar(rawValue, type) {
  const kind = (type ?? 'string').toLowerCase();
  if (kind === 'string') return rawValue;
  if (['int', 'integer', 'long', 'short', 'byte'].includes(kind)) {
    if (!/^-?\d+$/.test(rawValue)) throw new Error('graphml invalid integer');
    const value = Number(rawValue);
    if (!nodeMaxSafe(value)) throw new Error('graphml unsafe integer');
    return value;
  }
  if (kind === 'boolean') {
    if (rawValue === 'true') return true;
    if (rawValue === 'false') return false;
    throw new Error('graphml invalid boolean');
  }
  throw new Error('graphml unsupported type');
}

function collectGraphmlKeys(root) {
  const keys = {};
  for (const child of root.children) {
    if (child.name !== 'key') continue;
    const id = child.attrs.id;
    const target = child.attrs.for;
    const name = child.attrs['attr.name'];
    if (typeof id !== 'string' || id === '' || (target !== 'node' && target !== 'edge') || typeof name !== 'string' || name === '') {
      throw new Error('graphml invalid key');
    }
    if (Object.hasOwn(keys, id)) throw new Error('graphml duplicate key');
    if (child.text.trim() !== '' || child.children.length > 0) throw new Error('graphml invalid key');
    keys[id] = { target, name, type: child.attrs['attr.type'] ?? 'string' };
  }
  return keys;
}

function parseGraphmlData(node, keys) {
  const values = {};
  for (const child of node.children) {
    if (child.name !== 'data' || child.children.length > 0) throw new Error('graphml invalid data');
    const keyId = child.attrs.key;
    if (typeof keyId !== 'string' || !Object.hasOwn(keys, keyId)) throw new Error('graphml unknown key');
    const definition = keys[keyId];
    if (definition.target !== node.target) throw new Error('graphml key target mismatch');
    if (Object.hasOwn(values, definition.name)) throw new Error('graphml duplicate data');
    values[definition.name] = { value: decodeXmlEntities(child.text), type: definition.type };
  }
  return values;
}

function parseGraphmlDocument(root) {
  if (root.name !== 'graphml') throw new Error('graphml root invalid');
  const keys = collectGraphmlKeys(root);
  const graphs = root.children.filter((child) => child.name === 'graph');
  if (graphs.length !== 1 || root.children.some((child) => child.name !== 'key' && child.name !== 'graph')) {
    throw new Error('graphml graph invalid');
  }
  const rawNodes = [];
  const rawEdges = [];
  for (const child of graphs[0].children) {
    if (child.name === 'node') {
      const id = child.attrs.id;
      if (typeof id !== 'string' || id === '') throw new Error('graphml invalid node id');
      child.target = 'node';
      const values = parseGraphmlData(child, keys);
      const labelData = values.labelV;
      if (labelData === undefined) throw new Error('graphml missing node label');
      const properties = {};
      for (const [name, entry] of Object.entries(values)) {
        if (name === 'labelV') continue;
        properties[name] = graphmlScalar(entry.value, entry.type);
      }
      rawNodes.push({ id, label: labelData.value, properties });
    } else if (child.name === 'edge') {
      const source = child.attrs.source;
      const target = child.attrs.target;
      if (typeof source !== 'string' || typeof target !== 'string') throw new Error('graphml invalid edge');
      child.target = 'edge';
      const values = parseGraphmlData(child, keys);
      const labelData = values.labelE;
      if (labelData === undefined) throw new Error('graphml missing edge label');
      const other = Object.entries(values).filter(([name]) => name !== 'labelE');
      if (other.length > 1) throw new Error('graphml invalid edge property');
      const propertyName = other.length === 0 ? undefined : other[0][0];
      const property = other.length === 0 ? null : graphmlScalar(other[0][1].value, other[0][1].type);
      rawEdges.push({ srcId: source, dstId: target, label: labelData.value, propertyName, property });
    } else throw new Error('graphml invalid graph child');
  }
  return { rawNodes, rawEdges };
}

export function normalizeGraphml(files, schema) {
  const validated = validateSerializationFiles(files);
  if (validated.length === 0) throw new Error('graphml missing file');
  const xmlFiles = validated.filter((file) => file.path.toLowerCase().endsWith('.xml'));
  const chosen = xmlFiles.length > 0 ? xmlFiles : (validated.length === 1 ? validated : []);
  if (chosen.length === 0) throw new Error('graphml missing file');
  const rawNodes = [];
  const rawEdges = [];
  for (let i = 0; i < chosen.length; i += 1) {
    const root = parseXmlTree(chosen[i].content);
    const parsed = parseGraphmlDocument(root);
    const prefix = `${i}\u0000`;
    for (const node of parsed.rawNodes) rawNodes.push({ ...node, id: prefix + node.id });
    for (const edge of parsed.rawEdges) rawEdges.push({ ...edge, srcId: prefix + edge.srcId, dstId: prefix + edge.dstId });
  }
  return { files: validated.map((file) => file.path), graph: normalizeGenericGraph(rawNodes, rawEdges, schema) };
}

function parseCsv(text) {
  const input = normalizeLf(String(text)).replaceAll('\r', '\n').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let afterQuote = false;
  const finishRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = '';
    afterQuote = false;
  };
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else cell += char;
      continue;
    }
    if (afterQuote) {
      if (char === ',') {
        row.push(cell);
        cell = '';
        afterQuote = false;
      } else if (char === '\n') finishRow();
      else throw new Error('neo4jcsv invalid quote');
      continue;
    }
    if (char === '"') {
      if (cell !== '') throw new Error('neo4jcsv invalid quote');
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') finishRow();
    else cell += char;
  }
  if (quoted) throw new Error('neo4jcsv unclosed quote');
  if (afterQuote || cell !== '' || row.length > 0) finishRow();
  return rows.filter((entry) => entry.length > 1 || entry[0] !== '');
}

function parseNeo4jHeader(columns) {
  const specials = new Set();
  const names = new Set();
  return columns.map((column) => {
    const special = /^:(ID|LABEL|START_ID|END_ID|TYPE)$/.exec(column);
    if (special !== null) {
      if (specials.has(special[1])) throw new Error('neo4jcsv duplicate column');
      specials.add(special[1]);
      return { special: special[1] };
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(?::(int|long|float|double|boolean|byte|short|char|string)(\[\])?)?$/.exec(column);
    if (match === null) throw new Error('neo4jcsv header invalid');
    if (names.has(match[1])) throw new Error('neo4jcsv duplicate column');
    names.add(match[1]);
    return { name: match[1], type: match[2] ?? 'string', array: match[3] === '[]' };
  });
}

function parseNeo4jScalar(value, column) {
  if (column.type === 'int' || column.type === 'long' || column.type === 'short' || column.type === 'byte') {
    if (!/^-?\d+$/.test(value)) throw new Error('neo4jcsv invalid integer');
    const number = Number(value);
    if (!nodeMaxSafe(number)) throw new Error('neo4jcsv unsafe integer');
    return number;
  }
  if (column.type === 'boolean') {
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new Error('neo4jcsv invalid boolean');
  }
  if (column.type === 'float' || column.type === 'double') throw new Error('neo4jcsv unsupported number');
  return value;
}

function parseNeo4jCell(value, column) {
  if (value === '') return undefined;
  if (column.array) return value.split(';').map((item) => parseNeo4jScalar(item, column));
  return parseNeo4jScalar(value, column);
}

function neo4jRows(group) {
  if (group.header === undefined || group.data === undefined) throw new Error('neo4jcsv missing header');
  const headerRows = parseCsv(group.header);
  if (headerRows.length !== 1) throw new Error('neo4jcsv header invalid');
  const columns = parseNeo4jHeader(headerRows[0]);
  return { columns, rows: parseCsv(group.data) };
}

function collectNeo4jGroups(validated) {
  const groups = new Map();
  for (const file of validated) {
    const match = /^(nodes|edges)_(.+)_(header|data|cypher)\.csv$/.exec(file.path);
    if (match === null) continue;
    const key = `${match[1]}\u0000${match[2]}`;
    if (!groups.has(key)) groups.set(key, { kind: match[1], label: match[2] });
    const group = groups.get(key);
    if (group[match[3]] !== undefined) throw new Error('neo4jcsv duplicate file');
    group[match[3]] = file.content;
  }
  return groups;
}

function collectNeo4jNodes(groups) {
  const nodeById = new Map();
  for (const group of groups.values()) {
    if (group.kind !== 'nodes') continue;
    const { columns, rows } = neo4jRows(group);
    const idIndex = columns.findIndex((column) => column.special === 'ID');
    const labelIndex = columns.findIndex((column) => column.special === 'LABEL');
    if (idIndex === -1 || labelIndex === -1) throw new Error('neo4jcsv missing node column');
    for (const row of rows) {
      if (row.length !== columns.length) throw new Error('neo4jcsv row width');
      const id = parseNeo4jCell(row[idIndex], { type: 'long' });
      if (!nodeMaxSafe(id) || nodeById.has(id)) throw new Error('neo4jcsv node id invalid');
      const label = row[labelIndex];
      if (typeof label !== 'string' || label === '') throw new Error('neo4jcsv node label invalid');
      const properties = {};
      for (let i = 0; i < columns.length; i += 1) {
        if (columns[i].special !== undefined) continue;
        const value = parseNeo4jCell(row[i], columns[i]);
        if (value !== undefined) properties[columns[i].name] = value;
      }
      nodeById.set(id, { id, label, properties });
    }
  }
  return [...nodeById.values()];
}

function collectNeo4jEdges(groups) {
  const rawEdges = [];
  for (const group of groups.values()) {
    if (group.kind !== 'edges') continue;
    const { columns, rows } = neo4jRows(group);
    const startIndex = columns.findIndex((column) => column.special === 'START_ID');
    const endIndex = columns.findIndex((column) => column.special === 'END_ID');
    const typeIndex = columns.findIndex((column) => column.special === 'TYPE');
    if (startIndex === -1 || endIndex === -1 || typeIndex === -1) throw new Error('neo4jcsv missing edge column');
    for (const row of rows) {
      if (row.length !== columns.length) throw new Error('neo4jcsv row width');
      const srcId = parseNeo4jCell(row[startIndex], { type: 'long' });
      const dstId = parseNeo4jCell(row[endIndex], { type: 'long' });
      if (!nodeMaxSafe(srcId) || !nodeMaxSafe(dstId)) throw new Error('neo4jcsv endpoint invalid');
      const label = row[typeIndex];
      if (typeof label !== 'string' || label === '') throw new Error('neo4jcsv edge label invalid');
      const properties = {};
      for (let i = 0; i < columns.length; i += 1) {
        if (columns[i].special !== undefined) continue;
        let value = parseNeo4jCell(row[i], columns[i]);
        if (value === undefined && !columns[i].array && columns[i].type === 'string') value = '';
        if (value !== undefined) properties[columns[i].name] = value;
      }
      const names = Object.keys(properties);
      if (names.length > 1) throw new Error('neo4jcsv edge property invalid');
      const propertyName = names.length === 0 ? undefined : names[0];
      rawEdges.push({ srcId, dstId, label, propertyName, property: names.length === 0 ? null : properties[names[0]] });
    }
  }
  return rawEdges;
}

export function normalizeNeo4jCsv(files, schema) {
  const validated = validateSerializationFiles(files);
  if (validated.length === 0) throw new Error('neo4jcsv missing files');
  const groups = collectNeo4jGroups(validated);
  const rawNodes = collectNeo4jNodes(groups);
  const rawEdges = collectNeo4jEdges(groups);
  return { files: validated.map((file) => file.path), graph: normalizeGenericGraph(rawNodes, rawEdges, schema) };
}
