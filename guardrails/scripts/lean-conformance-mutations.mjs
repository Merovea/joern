import { canonicalJson, sha256Bytes } from './json-support.mjs';

const FLOW_FIXTURE_SHA256 = '620e03841fdde4c440ae70838be62cf03c4e528c7f9290f234f8621568692050';

export function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function sortedObject(entries) {
  const result = {};
  for (const key of Object.keys(entries).sort()) result[key] = entries[key];
  return result;
}

function firstStringProperty(node) {
  if (node === null || typeof node !== 'object' || node.properties === null || typeof node.properties !== 'object') return null;
  for (const [name, value] of Object.entries(node.properties)) {
    if (typeof value === 'string') return [name, value];
  }
  return null;
}

function collapseRuns(text) {
  return text.replace(/[ \t\n\u000B\f\r]+/g, ' ');
}

function reverseKeys(value) {
  const result = {};
  for (const key of Object.keys(value).reverse()) result[key] = value[key];
  return result;
}

function countsOfRecords(records) {
  const counts = {};
  for (const record of records) {
    const label = typeof record?.label === 'string' ? record.label : '';
    counts[label] = (counts[label] ?? 0) + 1;
  }
  return sortedObject(counts);
}
function compareCanonical(leftValue, rightValue) {
  const leftText = canonicalJson(leftValue);
  const rightText = canonicalJson(rightValue);
  return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
}
function sortGraphNodes(graph) {
  graph.nodes.sort((leftNode, rightNode) => compareCanonical(
    { label: leftNode.label, properties: leftNode.properties },
    { label: rightNode.label, properties: rightNode.properties }
  ));
}

function sortGraphEdges(graph) {
  graph.edges.sort((leftEdge, rightEdge) => compareCanonical(leftEdge, rightEdge));
}

function refreshSerializationDerived(contract) {
  const graph = contract.graph;
  graph.nodeCounts = countsOfRecords(graph.nodes);
  graph.edgeCounts = countsOfRecords(graph.edges);
  contract.graphDigest = sha256Bytes(Buffer.from(canonicalJson({ nodes: graph.nodes, edges: graph.edges }), 'utf8'));
  contract.nodeCount = graph.nodes.length; contract.edgeCount = graph.edges.length;
  contract.nodeLabelCounts = cloneJson(graph.nodeCounts); contract.edgeLabelCounts = cloneJson(graph.edgeCounts);
  return contract;
}

function runtimeGraph(graph) {
  return { nodes: cloneJson(graph.nodes), edges: cloneJson(graph.edges) };
}

function runtimeDocument(sourceGraph, observedByFormat) {
  return {
    version: 1,
    fixturePath: 'guardrails/contracts/cli/fixtures/flow/flow.c',
    fixtureSha256: FLOW_FIXTURE_SHA256,
    sourceGraph: cloneJson(sourceGraph),
    formats: [
      {
        id: 'cpg-binary',
        collapseWhitespace: false,
        dropOverlays: false,
        dropEmptyStrings: false,
        observedGraph: cloneJson(observedByFormat['cpg-binary'] ?? sourceGraph)
      },
      {
        id: 'graphml',
        collapseWhitespace: true,
        dropOverlays: true,
        dropEmptyStrings: false,
        observedGraph: cloneJson(observedByFormat.graphml ?? sourceGraph)
      },
      {
        id: 'graphson',
        collapseWhitespace: false,
        dropOverlays: false,
        dropEmptyStrings: false,
        observedGraph: cloneJson(observedByFormat.graphson ?? sourceGraph)
      },
      {
        id: 'neo4jcsv',
        collapseWhitespace: false,
        dropOverlays: false,
        dropEmptyStrings: true,
        observedGraph: cloneJson(observedByFormat.neo4jcsv ?? sourceGraph)
      }
    ]
  };
}

function baseRuntimeGraph(base) {
  return runtimeGraph(base.graph);
}

function mutationRuntimeWhitespace(base) {
  const sourceGraph = baseRuntimeGraph(base);
  let propertyName = null;
  let nodeIndex = -1;
  let sourceText = null;
  for (let index = 0; index < sourceGraph.nodes.length && nodeIndex < 0; index += 1) {
    const found = firstStringProperty(sourceGraph.nodes[index]);
    if (found !== null) {
      nodeIndex = index;
      propertyName = found[0];
      sourceText = `  ${found[1]}\t\n  `;
    }
  }
  if (nodeIndex < 0) return runtimeDocument(sourceGraph, {});
  sourceGraph.nodes[nodeIndex].properties[propertyName] = sourceText;
  const graphmlObserved = cloneJson(sourceGraph);
  graphmlObserved.nodes[nodeIndex].properties[propertyName] = collapseRuns(sourceText);
  return runtimeDocument(sourceGraph, { graphml: graphmlObserved });
}

function mutationRuntimeWhitespaceMismatch(base) {
  const sourceGraph = baseRuntimeGraph(base);
  let propertyName = null;
  let nodeIndex = -1;
  for (let index = 0; index < sourceGraph.nodes.length && nodeIndex < 0; index += 1) {
    const found = firstStringProperty(sourceGraph.nodes[index]);
    if (found !== null) {
      nodeIndex = index;
      propertyName = found[0];
      sourceGraph.nodes[index].properties[propertyName] = `  ${found[1]}\t\n  `;
    }
  }
  if (nodeIndex < 0) return runtimeDocument(sourceGraph, {});
  const graphmlObserved = cloneJson(sourceGraph);
  graphmlObserved.nodes[nodeIndex].properties[propertyName] = ' different value ';
  return runtimeDocument(sourceGraph, { graphml: graphmlObserved });
}

function mutationRuntimeOverlays(base) {
  const sourceGraph = baseRuntimeGraph(base);
  const graphmlObserved = cloneJson(sourceGraph);
  const metaIndex = sourceGraph.nodes.findIndex((node) => node.label === 'META_DATA');
  if (metaIndex < 0) return runtimeDocument(sourceGraph, {});
  graphmlObserved.nodes[metaIndex].properties.OVERLAYS = ['different', 'overlay'];
  return runtimeDocument(sourceGraph, { graphml: graphmlObserved });
}

function mutationRuntimeEmptyStrings(base) {
  const sourceGraph = baseRuntimeGraph(base);
  let nodeIndex = sourceGraph.nodes.findIndex((node) => node.properties !== null && typeof node.properties === 'object');
  if (nodeIndex < 0) nodeIndex = 0;
  const properties = { ...sourceGraph.nodes[nodeIndex].properties, EMPTY_PROP: '' };
  sourceGraph.nodes[nodeIndex].properties = sortedObject(properties);
  const observedNeo4j = cloneJson(sourceGraph);
  delete observedNeo4j.nodes[nodeIndex].properties.EMPTY_PROP;
  observedNeo4j.nodes[nodeIndex].properties = sortedObject(observedNeo4j.nodes[nodeIndex].properties);
  for (const edge of observedNeo4j.edges) {
    if (edge.property === '') edge.property = null;
  }
  return runtimeDocument(sourceGraph, { neo4jcsv: observedNeo4j });
}

function mutationRuntimeDuplicateMultiplicity(base) {
  const sourceGraph = baseRuntimeGraph(base);
  sourceGraph.nodes.push(cloneJson(sourceGraph.nodes[0]));
  return runtimeDocument(sourceGraph, {});
}

function mutationRuntimeVersion(base) {
  const document = runtimeDocument(baseRuntimeGraph(base), {});
  document.version = 2;
  return document;
}

function mutationSnapshotDuplicateIdentical(base) {
  const snapshot = cloneJson(base);
  const node = snapshot.nodes[0];
  snapshot.nodes.splice(1, 0, cloneJson(node));
  if (snapshot.nodeCounts && Object.hasOwn(snapshot.nodeCounts, node.label)) {
    snapshot.nodeCounts = sortedObject({ ...snapshot.nodeCounts, [node.label]: snapshot.nodeCounts[node.label] + 1 });
  }
  return snapshot;
}

function mutationSnapshotDuplicateConflicting(base) {
  const snapshot = cloneJson(base);
  let nodeIndex = -1;
  let propertyName = null;
  for (let index = 0; index < snapshot.nodes.length && nodeIndex < 0; index += 1) {
    const found = firstStringProperty(snapshot.nodes[index]);
    if (found !== null) {
      nodeIndex = index;
      propertyName = found[0];
    }
  }
  if (nodeIndex < 0) nodeIndex = 0;
  const duplicate = cloneJson(snapshot.nodes[nodeIndex]);
  if (propertyName !== null) duplicate.properties[propertyName] = `${duplicate.properties[propertyName]}x`;
  snapshot.nodes.splice(nodeIndex + 1, 0, duplicate);
  return snapshot;
}

function mutationSnapshotSwapNodes(base) {
  const snapshot = cloneJson(base);
  for (let index = 0; index + 1 < snapshot.nodes.length; index += 1) {
    const leftText = canonicalJson({ label: snapshot.nodes[index].label, properties: snapshot.nodes[index].properties });
    const rightText = canonicalJson({ label: snapshot.nodes[index + 1].label, properties: snapshot.nodes[index + 1].properties });
    if (leftText !== rightText) {
      const temporary = snapshot.nodes[index];
      snapshot.nodes[index] = snapshot.nodes[index + 1];
      snapshot.nodes[index + 1] = temporary;
      break;
    }
  }
  return snapshot;
}

function mutationSnapshotSwapEdges(base) {
  const snapshot = cloneJson(base);
  for (let index = 0; index + 1 < snapshot.edges.length; index += 1) {
    if (canonicalJson(snapshot.edges[index]) !== canonicalJson(snapshot.edges[index + 1])) {
      const temporary = snapshot.edges[index];
      snapshot.edges[index] = snapshot.edges[index + 1];
      snapshot.edges[index + 1] = temporary;
      break;
    }
  }
  return snapshot;
}

function mutationSnapshotInvalidNodeKey(base) {
  const snapshot = cloneJson(base);
  snapshot.nodes[0].key = 'F'.repeat(64);
  return snapshot;
}

function mutationSnapshotPropertyWrongType(base) {
  const snapshot = cloneJson(base);
  for (const node of snapshot.nodes) {
    if (node.properties && Object.hasOwn(node.properties, 'NAME') && typeof node.properties.NAME === 'string') {
      node.properties.NAME = 123;
      return snapshot;
    }
    const found = firstStringProperty(node);
    if (found !== null) {
      node.properties[found[0]] = 123;
      return snapshot;
    }
  }
  return snapshot;
}

function mutationSnapshotPropertyDefault(base) {
  const snapshot = cloneJson(base);
  for (const node of snapshot.nodes) {
    if (node.properties && Object.hasOwn(node.properties, 'ORDER')) {
      node.properties.ORDER = -1;
      return snapshot;
    }
  }
  return snapshot;
}

function mutationSnapshotMetaDataHash(base) {
  const snapshot = cloneJson(base);
  const metaData = snapshot.nodes.find((node) => node.label === 'META_DATA');
  if (metaData !== undefined) metaData.properties = sortedObject({ ...metaData.properties, HASH: 'invalid' });
  return snapshot;
}

function mutationSnapshotEdgeMissingEndpoint(base) {
  const snapshot = cloneJson(base);
  snapshot.edges[0].dst = 'f'.repeat(64);
  return snapshot;
}

function mutationSnapshotEdgeProperty(base) {
  const snapshot = cloneJson(base);
  for (const edge of snapshot.edges) {
    if (edge.property === null && edge.label !== 'REACHING_DEF' && edge.label !== 'VARIABLE') {
      edge.property = 'invalid';
      break;
    }
  }
  return snapshot;
}

function mutationSnapshotNodeCount(base) {
  const snapshot = cloneJson(base);
  const keys = Object.keys(snapshot.nodeCounts);
  if (keys.length > 0) {
    snapshot.nodeCounts[keys[0]] = snapshot.nodeCounts[keys[0]] + 1;
  }
  return snapshot;
}

function mutationSnapshotQueryFiles(base) {
  const snapshot = cloneJson(base);
  if (Array.isArray(snapshot.queryResults.files) && snapshot.queryResults.files.length > 0) {
    snapshot.queryResults.files = snapshot.queryResults.files.slice(1);
  } else {
    snapshot.queryResults.files = ['missing.c'];
  }
  return snapshot;
}

function mutationSnapshotQueryDuplicates(base) {
  const snapshot = cloneJson(base);
  const calls = snapshot.queryResults.calls;
  if (Array.isArray(calls) && calls.length > 0) snapshot.queryResults.calls = [calls[0], calls[0], ...calls.slice(1)];
  snapshot.queryResults.identifiers = [];
  return snapshot;
}

function mutationSerializationNestedObjectOrder(base) {
  const document = cloneJson(base);
  const graph = document.graph;
  const nodeIndex = graph.nodes.findIndex((node) => node.properties !== null && typeof node.properties === 'object' && Object.keys(node.properties).length > 0);
  if (nodeIndex < 0) return document;
  const node = graph.nodes[nodeIndex];
  const oldKey = node.key;
  const properties = {};
  const keys = [...Object.keys(node.properties), 'X_NESTED'].sort();
  for (const key of keys) {
    if (key === 'X_NESTED') properties[key] = { b: 2, a: 1 };
    else properties[key] = node.properties[key];
  }
  const updated = { ...node, properties };
  updated.key = sha256Bytes(Buffer.from(canonicalJson({ label: updated.label, properties: updated.properties }), 'utf8'));
  graph.nodes[nodeIndex] = updated;
  for (const edge of graph.edges) {
    if (edge.src === oldKey) edge.src = updated.key;
    if (edge.dst === oldKey) edge.dst = updated.key;
  }
  graph.nodes.sort((left, right) => {
    const leftText = canonicalJson({ label: left.label, properties: left.properties });
    const rightText = canonicalJson({ label: right.label, properties: right.properties });
    return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
  });
  graph.edges.sort((left, right) => {
    const leftText = canonicalJson(left);
    const rightText = canonicalJson(right);
    return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
  });
  document.graphDigest = sha256Bytes(Buffer.from(canonicalJson({ nodes: graph.nodes, edges: graph.edges }), 'utf8'));
  return document;
}

export const CONFORMANCE_MUTATIONS = {
  'schema-version-2': (base) => {
    const value = cloneJson(base);
    value.version = 2;
    return value;
  },
  'schema-cpg-version-empty': (base) => {
    const value = cloneJson(base);
    value.cpgVersion = '';
    return value;
  },
  'schema-languages-unsorted': (base) => {
    const value = cloneJson(base);
    value.languages = [...value.languages].reverse();
    return value;
  },
  'schema-operators-unsorted': (base) => {
    const value = cloneJson(base);
    value.operators = [...value.operators].reverse();
    return value;
  },
  'schema-operators-empty': (base) => {
    const value = cloneJson(base);
    value.operators = [];
    return value;
  },
  'schema-property-type-invalid': (base) => {
    const value = cloneJson(base);
    const key = Object.keys(value.propertyTypes)[0];
    value.propertyTypes[key].formalType = 'BadType';
    return value;
  },
  'schema-property-default-invalid': (base) => {
    const value = cloneJson(base);
    const key = Object.keys(value.propertyDefaults)[0];
    value.propertyDefaults[key] = [];
    return value;
  },
  'schema-node-properties-unsorted': (base) => {
    const value = cloneJson(base);
    value.nodeProperties = reverseKeys(value.nodeProperties);
    return value;
  },
  'schema-edge-property-invalid': (base) => {
    const value = cloneJson(base);
    const key = Object.keys(value.edgeProperties)[0];
    value.edgeProperties[key] = '';
    return value;
  },
  'schema-edge-endpoints-source': (base) => {
    const value = cloneJson(base);
    value.edgeEndpoints.source = 'wrong source';
    return value;
  },
  'schema-edge-endpoints-unknown-pair': (base) => {
    const value = cloneJson(base);
    const label = Object.keys(value.edgeEndpoints.edges)[0];
    value.edgeEndpoints.edges[label].pairs[0].source = 'UNKNOWN_LABEL';
    return value;
  },
  'schema-edge-endpoints-cardinality': (base) => {
    const value = cloneJson(base);
    const label = Object.keys(value.edgeEndpoints.edges)[0];
    value.edgeEndpoints.edges[label].pairs[0].cardinalityIn = 'invalid';
    return value;
  },
  'schema-edge-endpoints-malformed': (base) => {
    const value = cloneJson(base); const label = Object.keys(value.edgeEndpoints.edges)[0]; value.edgeEndpoints.edges[label] = { pairs: [] };
    return value;
  },
  'schema-tag-node-pair-valid': (base) => {
    const value = cloneJson(base);
    value.nodeProperties.TAG_NODE_PAIR = ['NAME'];
    return value;
  },
  'schema-extra-top-level-key': (base) => {
    const value = cloneJson(base);
    value.extra = true;
    return value;
  },
  'snapshot-version-2': (base) => {
    const value = cloneJson(base);
    value.version = 2;
    return value;
  },
  'snapshot-remove-observables': (base) => {
    const value = cloneJson(base);
    delete value.observables;
    return value;
  },
  'snapshot-observables-array': (base) => {
    const value = cloneJson(base);
    value.observables = [];
    return value;
  },
  'snapshot-swap-nodes': mutationSnapshotSwapNodes,
  'snapshot-invalid-node-key': mutationSnapshotInvalidNodeKey,
  'snapshot-duplicate-identical-node': mutationSnapshotDuplicateIdentical,
  'snapshot-duplicate-conflicting-node': mutationSnapshotDuplicateConflicting,
  'snapshot-property-wrong-type': mutationSnapshotPropertyWrongType,
  'snapshot-property-default': mutationSnapshotPropertyDefault,
  'snapshot-meta-data-hash': mutationSnapshotMetaDataHash,
  'snapshot-swap-edges': mutationSnapshotSwapEdges,
  'snapshot-edge-missing-endpoint': mutationSnapshotEdgeMissingEndpoint,
  'snapshot-edge-property': mutationSnapshotEdgeProperty,
  'snapshot-node-count': mutationSnapshotNodeCount,
  'snapshot-query-files': mutationSnapshotQueryFiles,
  'snapshot-query-duplicates': mutationSnapshotQueryDuplicates,
  'serialization-version-2': (base) => {
    const value = cloneJson(base);
    value.version = 2;
    return value;
  },
  'serialization-fixture-id': (base) => {
    const value = cloneJson(base);
    value.fixtureId = 'other';
    return value;
  },
  'serialization-source-fixture': (base) => {
    const value = cloneJson(base);
    value.sourceFixture = 'other.c';
    return value;
  },
  'serialization-unsorted-node-properties': (base) => {
    const value = cloneJson(base);
    value.graph.nodes[0].properties = reverseKeys(value.graph.nodes[0].properties);
    return value;
  },
  'serialization-unsorted-nodes': (base) => {
    const value = cloneJson(base);
    for (let index = 0; index + 1 < value.graph.nodes.length; index += 1) {
      const leftText = canonicalJson({ label: value.graph.nodes[index].label, properties: value.graph.nodes[index].properties });
      const rightText = canonicalJson({ label: value.graph.nodes[index + 1].label, properties: value.graph.nodes[index + 1].properties });
      if (leftText !== rightText) {
        const temporary = value.graph.nodes[index];
        value.graph.nodes[index] = value.graph.nodes[index + 1];
        value.graph.nodes[index + 1] = temporary;
        break;
      }
    }
    return refreshSerializationDerived(value);
  },
  'serialization-unsorted-edges': (base) => {
    const value = cloneJson(base);
    for (let index = 0; index + 1 < value.graph.edges.length; index += 1) {
      if (canonicalJson(value.graph.edges[index]) !== canonicalJson(value.graph.edges[index + 1])) {
        const temporary = value.graph.edges[index];
        value.graph.edges[index] = value.graph.edges[index + 1];
        value.graph.edges[index + 1] = temporary;
        break;
      }
    }
    return refreshSerializationDerived(value);
  },
  'serialization-disallowed-endpoint-pair': (base) => {
    const value = cloneJson(base);
    const labelByKey = new Map(value.graph.nodes.map((node) => [node.key, node.label]));
    const candidate = value.graph.nodes.find((node) => node.label === 'BINDING');
    const edge = value.graph.edges.find((entry) => entry.label === 'AST' && labelByKey.get(entry.src) === 'METHOD' && labelByKey.get(entry.dst) === 'BLOCK');
    if (candidate !== undefined && edge !== undefined) edge.dst = candidate.key;
    sortGraphEdges(value.graph);
    return refreshSerializationDerived(value);
  },
  'serialization-empty-node-label': (base) => {
    const value = cloneJson(base);
    const node = value.graph.nodes.find((entry) => entry.label === 'META_DATA');
    if (node !== undefined) { node.label = ''; node.key = sha256Bytes(Buffer.from(canonicalJson({ label: node.label, properties: node.properties }), 'utf8')); }
    sortGraphNodes(value.graph);
    return refreshSerializationDerived(value);
  },
  'serialization-missing-endpoint': (base) => {
    const value = cloneJson(base);
    value.graph.edges[0].dst = 'f'.repeat(64);
    return value;
  },
  'serialization-bad-edge-property': (base) => {
    const value = cloneJson(base);
    for (const edge of value.graph.edges) {
      if (edge.property === null && edge.label !== 'REACHING_DEF' && edge.label !== 'VARIABLE') {
        edge.property = 'invalid';
        break;
      }
    }
    return value;
  },
  'serialization-nested-object-order': mutationSerializationNestedObjectOrder,
  'serialization-roundtrips-equal-false': (base) => {
    const value = cloneJson(base);
    value.roundTrips[0].equal = false;
    return value;
  },
  'serialization-roundtrips-removed': (base) => {
    const value = cloneJson(base);
    value.roundTrips.pop();
    return value;
  },
  'serialization-observation-binary-false': (base) => {
    const value = cloneJson(base);
    value.observations.binaryRoundTrip = false;
    return value;
  },
  'serialization-observation-dot-dump': (base) => {
    const value = cloneJson(base);
    value.observations.dotDumpFiles.push('bad.dot');
    return value;
  },
  'serialization-observation-neo4j-invalid': (base) => {
    const value = cloneJson(base);
    value.observations.neo4jcsvFiles = ['bad.csv'];
    return value;
  },
  'serialization-observation-neo4j-valid': (base) => {
    const value = cloneJson(base);
    value.observations.neo4jcsvFiles = ['nodes_alt_data.csv', 'nodes_alt_header.csv'];
    return value;
  },
  'runtime-whitespace': mutationRuntimeWhitespace,
  'runtime-whitespace-mismatch': mutationRuntimeWhitespaceMismatch,
  'runtime-overlays': mutationRuntimeOverlays,
  'runtime-empty-strings': mutationRuntimeEmptyStrings,
  'runtime-duplicate-multiplicity': mutationRuntimeDuplicateMultiplicity,
  'runtime-version-2': mutationRuntimeVersion
};

export const CONFORMANCE_CANONICAL_MUTATIONS = {
  'canonical-sorted-keys': () => '{"b":2,"a":1}',
  'canonical-escapes': () => '{"s":"é\\n\\"\\\\\\u0001"}',
  'canonical-surrogate-pair': () => '{"emoji":"\\ud83d\\ude00"}',
  'canonical-nested-order': () => '{"z":{"b":2,"a":1},"a":[1,true,null]}',
  'canonical-float': () => '{"n":1.5}',
  'canonical-unsafe-integer': () => '{"n":9007199254740992}',
  'canonical-invalid-escape': () => '{"a":"\\x"}',
  'canonical-trailing-comma': () => '{"a":1,}',
  'canonical-lone-surrogate': () => '{"a":"\\ud800"}',
  'canonical-lone-low-surrogate': () => '{"a":"\\udc00"}',
  'canonical-duplicate-key': () => '{"a":1,"a":2}',
  'canonical-trailing-text': () => '{"a":1} 2'
};
