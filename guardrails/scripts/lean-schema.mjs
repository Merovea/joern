const EXPECTED_SOURCE_PATHS = [
  'guardrails/lean/lean-toolchain',
  'guardrails/lean/pin.json',
  'guardrails/lean/lakefile.lean',
  'guardrails/lean/JoernGuardrails.lean',
  'guardrails/lean/JoernGuardrails/Basic.lean',
  'guardrails/lean/JoernGuardrails/Schema.lean',
  'guardrails/lean/JoernGuardrails/Snapshot.lean',
  'guardrails/lean/JoernGuardrails/Serialization.lean',
  'guardrails/lean/JoernGuardrails/Main.lean',
  'guardrails/lean/JoernGuardrails/Examples.lean',
  'guardrails/lean/JoernGuardrails/CheckTheorems.lean'
];

const EXPECTED_LEAN_FILES = [
  'guardrails/lean/lean-toolchain',
  'guardrails/lean/pin.json',
  'guardrails/lean/lakefile.lean',
  'guardrails/lean/JoernGuardrails.lean',
  'guardrails/lean/JoernGuardrails/Basic.lean',
  'guardrails/lean/JoernGuardrails/Schema.lean',
  'guardrails/lean/JoernGuardrails/Snapshot.lean',
  'guardrails/lean/JoernGuardrails/Serialization.lean',
  'guardrails/lean/JoernGuardrails/Main.lean',
  'guardrails/lean/JoernGuardrails/Examples.lean',
  'guardrails/lean/JoernGuardrails/CheckTheorems.lean'
];

const EXPECTED_CONTRACT_FILES = [
  'guardrails/contracts/lean/invariants.json',
  'guardrails/contracts/lean/conformance.json'
];

const EXPECTED_SCRIPTS = [
  'guardrails/scripts/check-lean.mjs',
  'guardrails/scripts/run-lean.mjs'
];

const EXPECTED_INVARIANTS = [
  {
    id: 'graph-schema',
    theorems: ['JoernGuardrails.Schema.checkSchema_iff'],
    producers: ['scala-oracle', 'rust-provider'],
    runtimeProducers: []
  },
  {
    id: 'behavior-snapshot',
    theorems: ['JoernGuardrails.Snapshot.checkSnapshot_iff'],
    producers: ['scala-oracle', 'rust-provider'],
    runtimeProducers: []
  },
  {
    id: 'serialization-graph',
    theorems: [
      'JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph',
      'JoernGuardrails.Serialization.projection_preserves_endpoints'
    ],
    producers: ['scala-oracle', 'rust-provider'],
    runtimeProducers: ['scala-oracle']
  }
];

const EXPECTED_THEOREM_SIGNATURES = [
  {
    name: 'JoernGuardrails.Schema.checkSchema_iff',
    type: '(graphSchema : GraphSchema) -> checkSchema graphSchema = true <-> SchemaInvariant graphSchema'
  },
  {
    name: 'JoernGuardrails.Snapshot.checkSnapshot_iff',
    type: '(graphSchema : GraphSchema) -> (snapshot : Snapshot) -> checkSnapshot graphSchema snapshot = true <-> SnapshotWellFormed graphSchema snapshot'
  },
  {
    name: 'JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph',
    type: '(graphRecord : GraphRecord) -> GraphRecordCanonical graphRecord -> decodeGraph (encodeGraph graphRecord) = some graphRecord'
  },
  {
    name: 'JoernGuardrails.Serialization.projection_preserves_endpoints',
    type: '(normalization : Normalization) -> (graphRecord : GraphRecord) -> GraphEndpointClosed graphRecord -> Exists (fun projectedGraph : ProjectedGraph => projectGraph normalization graphRecord = some projectedGraph /\\ projectedGraph.nodeCount = graphRecord.nodes.length /\\ projectedGraph.edgeCount = graphRecord.edges.length /\\ projectedGraph.labelCounts = labelCounts graphRecord /\\ projectedGraph.edges.all (fun edge => decide (Membership.mem projectedGraph.nodePayloads edge.srcPayload) && decide (Membership.mem projectedGraph.nodePayloads edge.dstPayload)) = true)'
  }
];

const EXPECTED_PIN = {
  version: '4.37.1',
  tag: 'v4.37.1',
  commit: '6be762c4573d467cf3159beda61a8e74cc269a36',
  urlBase: 'https://github.com/leanprover/lean4/releases/download/v4.37.1/',
  archives: {
    'linux-x86_64': { name: 'lean-4.37.1-linux.zip', sha256: '989267d989e6fa830df3106dc5fccddc97abf63e3ad9e19e697f47df62e5094c' },
    'linux-aarch64': { name: 'lean-4.37.1-linux_aarch64.zip', sha256: '8cb24d17a0aeab2d3d81b2113e31775e5130a5b0da61afd6f1f1675371ca2f21' },
    'darwin-x86_64': { name: 'lean-4.37.1-darwin.zip', sha256: 'eca187bcedcdd372d6c675cda394c6005b36194c7bcc3e4ecd5799b308e7f156' },
    'darwin-aarch64': { name: 'lean-4.37.1-darwin_aarch64.zip', sha256: '9a8b6e4ada5a92736a48dbb841fe7ce8a87a716adaa1b55cf84734e6c73f409d' },
    'windows-x86_64': { name: 'lean-4.37.1-windows.zip', sha256: '9d68c16e1b2c98cc7ffd6540ffaa1c4bc58cb0690263a7d7c892fe9d329df463' }
  }
};

const ABSOLUTE_THRESHOLDS = {
  minInvariants: 3,
  minTheorems: 4,
  minObservations: 31,
  minProviderObservations: 15,
  minConformanceCases: 24,
  minConformanceFamilies: 18
};

const THRESHOLD_KEYS = [
  'minInvariants',
  'minTheorems',
  'minObservations',
  'minProviderObservations',
  'minConformanceCases',
  'minConformanceFamilies'
];

const REQUIRED_FAMILIES = [
  'canonical-json',
  'schema-vocabulary',
  'schema-properties',
  'schema-endpoints',
  'snapshot-top-level',
  'snapshot-nodes',
  'snapshot-properties',
  'snapshot-edges',
  'snapshot-counts',
  'snapshot-queries',
  'serialization-graph',
  'serialization-contract-shape',
  'serialization-roundtrips',
  'serialization-observations',
  'normalization-whitespace',
  'normalization-overlays',
  'normalization-empty-strings',
  'duplicate-multiplicity'
];

const REQUIRED_KINDS = new Set(['schema', 'snapshot', 'serialization-contract', 'serialization-runtime', 'canonical-json']);
const REQUIRED_CASE_KEYS = ['id', 'family', 'kind', 'agreement', 'base', 'mutation', 'inputText', 'expected', 'expectedCode'];
const REQUIRED_CODES = new Set([
  'invalid-data',
  'schema-invariant',
  'snapshot-invariant',
  'serialization-contract-invariant',
  'serialization-runtime-invariant',
  'canonical-roundtrip',
  'graph-projection-mismatch',
  'missing-schema',
  'canonical-json-invalid'
]);
const NORMALIZATION_FAMILIES = new Set(['normalization-whitespace', 'normalization-overlays', 'normalization-empty-strings', 'duplicate-multiplicity']);
const LEAN_ONLY_MUTATIONS = new Set([
  'canonical-duplicate-key',
  'canonical-trailing-text',
  'schema-extra-top-level-key',
  'serialization-version-2',
  'runtime-whitespace',
  'runtime-whitespace-mismatch',
  'runtime-overlays',
  'runtime-empty-strings',
  'runtime-duplicate-multiplicity',
  'runtime-version-2'
]);
const FORBIDDEN_LEAN_TOKENS = new Set([
  'sorry',
  'sorryAx',
  'admit',
  'axiom',
  'native_decide',
  'ofReduceBool',
  'implemented_by',
  'extern',
  'unsafe',
  'partial',
  'debug.skipKernelTC',
  'skipKernelTC',
  'trustCompiler'
]);

const EXPECTED_THEOREM_DECLARATIONS = [
  { rel: 'guardrails/lean/JoernGuardrails/Schema.lean', namespace: 'JoernGuardrails.Schema', name: 'checkSchema_iff' },
  { rel: 'guardrails/lean/JoernGuardrails/Snapshot.lean', namespace: 'JoernGuardrails.Snapshot', name: 'checkSnapshot_iff' },
  {
    rel: 'guardrails/lean/JoernGuardrails/Serialization.lean',
    namespace: 'JoernGuardrails.Serialization',
    name: 'canonical_roundtrip_preserves_graph'
  },
  {
    rel: 'guardrails/lean/JoernGuardrails/Serialization.lean',
    namespace: 'JoernGuardrails.Serialization',
    name: 'projection_preserves_endpoints'
  }
];

const EXPECTED_ROOT_IMPORTS = [
  'import JoernGuardrails.Basic',
  'import JoernGuardrails.Schema',
  'import JoernGuardrails.Snapshot',
  'import JoernGuardrails.Serialization',
  'import JoernGuardrails.Main',
  'import JoernGuardrails.Examples',
  'import JoernGuardrails.CheckTheorems'
];

const LAKEFILE_SNIPPETS = [
  'package «joern-guardrails» where',
  'lean_lib JoernGuardrails where',
  'moreLeanArgs := #["-DwarningAsError=true"]',
  'lean_exe «joern-guardrails-lean» where',
  'root := `JoernGuardrails.Main'
];

export {
  ABSOLUTE_THRESHOLDS,
  LAKEFILE_SNIPPETS,
  EXPECTED_CONTRACT_FILES,
  EXPECTED_INVARIANTS,
  EXPECTED_LEAN_FILES,
  EXPECTED_PIN,
  EXPECTED_ROOT_IMPORTS,
  EXPECTED_SCRIPTS,
  EXPECTED_SOURCE_PATHS,
  EXPECTED_THEOREM_DECLARATIONS,
  EXPECTED_THEOREM_SIGNATURES,
  FORBIDDEN_LEAN_TOKENS,
  LEAN_ONLY_MUTATIONS,
  NORMALIZATION_FAMILIES,
  REQUIRED_CASE_KEYS,
  REQUIRED_CODES,
  REQUIRED_FAMILIES,
  REQUIRED_KINDS,
  THRESHOLD_KEYS
};
