import JoernGuardrails.Basic
import JoernGuardrails.Schema
import JoernGuardrails.Snapshot

namespace JoernGuardrails

structure GraphNode where
  key : String
  label : String
  properties : List (String × JValue)
  deriving Repr, BEq

structure GraphEdge where
  dst : String
  label : String
  property : Option JValue
  src : String
  deriving Repr, BEq

def graphEdgeNonnullBool (edge : GraphEdge) : Bool :=
  match edge.property with
  | none => true
  | some JValue.null => false
  | some _ => true

structure GraphRecord where
  nodes : List GraphNode
  edges : List GraphEdge
  deriving Repr, BEq

mutual
  def encodeValue : JValue → CJson
    | JValue.null => CJson.null
    | JValue.bool flag => CJson.bool flag
    | JValue.int number => CJson.int number
    | JValue.string text => CJson.string text
    | JValue.array items => CJson.array (encodeValues items)
    | JValue.object entries => CJson.object (encodeEntries entries)

  def encodeValues (items : List JValue) : List CJson :=
    match items with
    | [] => []
    | head :: tail => encodeValue head :: encodeValues tail

  def encodeEntries (entries : List (String × JValue)) : List (String × CJson) :=
    match entries with
    | [] => []
    | head :: tail => (head.1, encodeValue head.2) :: encodeEntries tail
end

mutual
  def decodeValue : CJson → JValue
    | CJson.null => JValue.null
    | CJson.bool flag => JValue.bool flag
    | CJson.int number => JValue.int number
    | CJson.string text => JValue.string text
    | CJson.array items => JValue.array (decodeValues items)
    | CJson.object entries => JValue.object (decodeEntries entries)

  def decodeValues (items : List CJson) : List JValue :=
    match items with
    | [] => []
    | head :: tail => decodeValue head :: decodeValues tail

  def decodeEntries (entries : List (String × CJson)) : List (String × JValue) :=
    match entries with
    | [] => []
    | head :: tail => (head.1, decodeValue head.2) :: decodeEntries tail
end

mutual
  theorem decodeValue_encodeValue (value : JValue) : decodeValue (encodeValue value) = value := by
    cases value with
    | null => rfl
    | bool flag => rfl
    | int number => rfl
    | string text => rfl
    | array items => simp [encodeValue, decodeValue, decodeValues_encodeValues items]
    | object entries => simp [encodeValue, decodeValue, decodeEntries_encodeEntries entries]

  theorem decodeValues_encodeValues (items : List JValue) : decodeValues (encodeValues items) = items := by
    cases items with
    | nil => rfl
    | cons head tail =>
        simp [encodeValues, decodeValues, decodeValue_encodeValue head, decodeValues_encodeValues tail]

  theorem decodeEntries_encodeEntries (entries : List (String × JValue)) :
      decodeEntries (encodeEntries entries) = entries := by
    cases entries with
    | nil => rfl
    | cons head tail =>
        simp [encodeEntries, decodeEntries, decodeValue_encodeValue head.2, decodeEntries_encodeEntries tail]
end

def encodeNode (node : GraphNode) : CJson :=
  CJson.object [
    ("key", CJson.string node.key),
    ("label", CJson.string node.label),
    ("properties", encodeValue (JValue.object node.properties))
  ]

def encodeEdge (edge : GraphEdge) : CJson :=
  CJson.object [
    ("dst", CJson.string edge.dst),
    ("label", CJson.string edge.label),
    ("property", match edge.property with | none => CJson.null | some value => encodeValue value),
    ("src", CJson.string edge.src)
  ]

def encodeGraph (graphRecord : GraphRecord) : CJson :=
  CJson.object [
    ("edges", CJson.array (graphRecord.edges.map encodeEdge)),
    ("nodes", CJson.array (graphRecord.nodes.map encodeNode))
  ]

def decodeNode (value : CJson) : Option GraphNode :=
  match value with
  | CJson.object entries =>
      match lookupC "key" entries, lookupC "label" entries, lookupC "properties" entries with
      | some (CJson.string key), some (CJson.string label), some (CJson.object properties) =>
          some { key := key, label := label, properties := decodeEntries properties }
      | _, _, _ => none
  | _ => none

def decodeEdge (value : CJson) : Option GraphEdge :=
  match value with
  | CJson.object entries =>
      match lookupC "dst" entries, lookupC "label" entries, lookupC "property" entries, lookupC "src" entries with
      | some (CJson.string dst), some (CJson.string label), some propertyJson, some (CJson.string src) =>
          let property :=
            match propertyJson with
            | CJson.null => none
            | other => some (decodeValue other)
          some { dst := dst, label := label, property := property, src := src }
      | _, _, _, _ => none
  | _ => none

def decodeNodes (items : List CJson) : Option (List GraphNode) :=
  match items with
  | [] => some []
  | head :: tail =>
      match decodeNode head, decodeNodes tail with
      | some node, some nodes => some (node :: nodes)
      | _, _ => none

def decodeEdges (items : List CJson) : Option (List GraphEdge) :=
  match items with
  | [] => some []
  | head :: tail =>
      match decodeEdge head, decodeEdges tail with
      | some edge, some edges => some (edge :: edges)
      | _, _ => none

def decodeGraph (value : CJson) : Option GraphRecord :=
  match value with
  | CJson.object entries =>
      match lookupC "nodes" entries, lookupC "edges" entries with
      | some (CJson.array nodeItems), some (CJson.array edgeItems) =>
          match decodeNodes nodeItems, decodeEdges edgeItems with
          | some nodes, some edges => some { nodes := nodes, edges := edges }
          | _, _ => none
      | _, _ => none
  | _ => none

theorem decodeNode_encodeNode (node : GraphNode) :
    decodeNode (encodeNode node) = some node := by
  simp [decodeNode, encodeNode, encodeValue, lookupC, decodeEntries_encodeEntries]

theorem decodeEdge_encodeEdge (edge : GraphEdge) (hnonnull : graphEdgeNonnullBool edge = true) :
    decodeEdge (encodeEdge edge) = some edge := by
  cases edge with
  | mk dst label property src =>
      cases property with
      | none => simp [decodeEdge, encodeEdge, lookupC]
      | some value =>
          cases value with
          | null => simp [graphEdgeNonnullBool] at hnonnull
          | bool flag => simp [decodeEdge, encodeEdge, lookupC, encodeValue, decodeValue]
          | int number => simp [decodeEdge, encodeEdge, lookupC, encodeValue, decodeValue]
          | string text => simp [decodeEdge, encodeEdge, lookupC, encodeValue, decodeValue]
          | array items =>
              simp [decodeEdge, encodeEdge, lookupC, encodeValue, decodeValue, decodeValues_encodeValues]
          | object entries =>
              simp [decodeEdge, encodeEdge, lookupC, encodeValue, decodeValue, decodeEntries_encodeEntries]

theorem decodeNodes_encodeNodes (nodes : List GraphNode) :
    decodeNodes (nodes.map encodeNode) = some nodes := by
  induction nodes with
  | nil => simp [decodeNodes]
  | cons head tail inductionHypothesis =>
      simp [decodeNodes, decodeNode_encodeNode head, inductionHypothesis]

theorem decodeEdges_encodeEdges (edges : List GraphEdge) (hnonnull : edges.all graphEdgeNonnullBool = true) :
    decodeEdges (edges.map encodeEdge) = some edges := by
  revert hnonnull
  induction edges with
  | nil => intro _; simp [decodeEdges]
  | cons head tail inductionHypothesis =>
      intro hnonnull
      have headNonNull : graphEdgeNonnullBool head = true :=
        (List.all_eq_true.mp hnonnull) head (by simp)
      have tailNonNull : tail.all graphEdgeNonnullBool = true :=
        List.all_eq_true.mpr (fun edge hedge => (List.all_eq_true.mp hnonnull) edge (by simp [hedge]))
      simp [decodeEdges, decodeEdge_encodeEdge head headNonNull, inductionHypothesis tailNonNull]

theorem decodeGraph_encodeGraph_exact (graphRecord : GraphRecord)
    (hnonnull : graphRecord.edges.all graphEdgeNonnullBool = true) :
    decodeGraph (encodeGraph graphRecord) = some graphRecord := by
  simp [encodeGraph, decodeGraph, lookupC, decodeNodes_encodeNodes, decodeEdges_encodeEdges graphRecord.edges hnonnull]

mutual
  def jValueCanonicalBool : JValue → Bool
    | JValue.null => true
    | JValue.bool _ => true
    | JValue.int _ => true
    | JValue.string _ => true
    | JValue.array items => jValuesCanonicalBool items
    | JValue.object entries =>
        isStrictSorted (entries.map (fun entry => entry.1)) && jEntriesCanonicalBool entries

  def jValuesCanonicalBool (items : List JValue) : Bool :=
    match items with
    | [] => true
    | head :: tail => jValueCanonicalBool head && jValuesCanonicalBool tail

  def jEntriesCanonicalBool (entries : List (String × JValue)) : Bool :=
    match entries with
    | [] => true
    | head :: tail => jValueCanonicalBool head.2 && jEntriesCanonicalBool tail
end

def graphNodePayloadValue (node : GraphNode) : JValue :=
  JValue.object [("label", JValue.string node.label), ("properties", JValue.object node.properties)]

def graphNodePayloadText (node : GraphNode) : String :=
  canonicalJson (graphNodePayloadValue node)

def graphEdgeJson (edge : GraphEdge) : JValue :=
  JValue.object [
    ("dst", JValue.string edge.dst),
    ("label", JValue.string edge.label),
    ("property", match edge.property with | none => JValue.null | some value => value),
    ("src", JValue.string edge.src)
  ]

def graphEdgeRecordText (edge : GraphEdge) : String :=
  canonicalJson (graphEdgeJson edge)

def graphNodeCanonicalBool (node : GraphNode) : Bool :=
  isStrictSorted (node.properties.map (fun entry => entry.1)) && jEntriesCanonicalBool node.properties

def graphEdgeCanonicalBool (edge : GraphEdge) : Bool :=
  graphEdgeNonnullBool edge &&
    match edge.property with
    | none => true
    | some value => jValueCanonicalBool value

def graphRecordCanonicalBool (graphRecord : GraphRecord) : Bool :=
  graphRecord.nodes.all graphNodeCanonicalBool &&
    graphRecord.edges.all graphEdgeCanonicalBool &&
    isNondecreasing (graphRecord.nodes.map graphNodePayloadText) &&
    isNondecreasing (graphRecord.edges.map graphEdgeRecordText)

abbrev GraphRecordCanonical (graphRecord : GraphRecord) : Prop :=
  graphRecordCanonicalBool graphRecord = true

def canonicalizeJValue (value : JValue) : JValue :=
  decodeValue (toCanonicalValue value)

def canonicalizeNode (node : GraphNode) : GraphNode :=
  { node with
    properties := (sortJEntries node.properties).map (fun entry => (entry.1, canonicalizeJValue entry.2)) }

def canonicalizeEdge (edge : GraphEdge) : GraphEdge :=
  { edge with
    property := match edge.property with
      | none => none
      | some value => some (canonicalizeJValue value) }

def canonicalizeGraph (graphRecord : GraphRecord) : GraphRecord :=
  { nodes := graphRecord.nodes.map canonicalizeNode, edges := graphRecord.edges.map canonicalizeEdge }

def lookupGraphNodeByKey (nodes : List GraphNode) (key : String) : Option GraphNode :=
  match nodes with
  | [] => none
  | node :: rest => if node.key == key then some node else lookupGraphNodeByKey rest key

def graphEndpointClosedBool (graphRecord : GraphRecord) : Bool :=
  let endpointsOk := graphRecord.edges.all (fun edge =>
    (lookupGraphNodeByKey graphRecord.nodes edge.src).isSome &&
      (lookupGraphNodeByKey graphRecord.nodes edge.dst).isSome)
  let duplicatesOk := graphRecord.nodes.all (fun node =>
    graphRecord.nodes.all (fun other =>
      if node.key == other.key then graphNodePayloadText node == graphNodePayloadText other else true))
  endpointsOk && duplicatesOk

def GraphEndpointClosed (graphRecord : GraphRecord) : Prop :=
  (∀ edge ∈ graphRecord.edges,
    (∃ node ∈ graphRecord.nodes, node.key = edge.src) ∧
    (∃ node ∈ graphRecord.nodes, node.key = edge.dst)) ∧
  (∀ node ∈ graphRecord.nodes, ∀ other ∈ graphRecord.nodes,
    node.key = other.key → graphNodePayloadText node = graphNodePayloadText other)

def graphNodeWellFormedBool (node : GraphNode) : Bool :=
  isHex64 node.key && isStrictSorted (node.properties.map (fun entry => entry.1))

def graphEdgePropertyAllowedBool (graphSchema : GraphSchema) (edge : GraphEdge) : Bool :=
  match lookupEdgeProperty graphSchema edge.label with
  | none =>
      match edge.property with
      | none => true
      | some value => isScalarJ value
  | some none =>
      match edge.property with
      | none => true
      | some _ => false
  | some (some _) =>
      match edge.property with
      | none => false
      | some value => isScalarJ value

def endpointMetadataUsableBool (graphSchema : GraphSchema) : Bool :=
  graphSchema.edgeEndpoints.source == "GraphSchema neighboraccessors" &&
    graphSchema.edgeEndpoints.edges.all (fun entry => !entry.2.pairs.isEmpty)

def graphEdgeEndpointAllowedBool (graphSchema : GraphSchema) (nodes : List GraphNode) (edge : GraphEdge) : Bool :=
  if !endpointMetadataUsableBool graphSchema then true
  else
    match lookupEdgeEndpointEntry graphSchema edge.label with
    | none => true
    | some metadata =>
        match lookupGraphNodeByKey nodes edge.src, lookupGraphNodeByKey nodes edge.dst with
        | some sourceNode, some targetNode =>
            metadata.pairs.any (fun pair => pair.source == sourceNode.label && pair.target == targetNode.label)
        | _, _ => true

def graphEdgeWellFormedBool (graphSchema : GraphSchema) (graphRecord : GraphRecord) (edge : GraphEdge) : Bool :=
  graphEdgePropertyAllowedBool graphSchema edge &&
    graphEdgeEndpointAllowedBool graphSchema graphRecord.nodes edge

def graphWellFormedBool (graphSchema : GraphSchema) (graphRecord : GraphRecord) : Bool :=
  !graphRecord.nodes.isEmpty &&
    !graphRecord.edges.isEmpty &&
    graphEndpointClosedBool graphRecord &&
    graphRecord.nodes.all graphNodeWellFormedBool &&
    graphRecord.edges.all (graphEdgeWellFormedBool graphSchema graphRecord) &&
    isNondecreasing (graphRecord.nodes.map graphNodePayloadText) &&
    isNondecreasing (graphRecord.edges.map graphEdgeRecordText)

abbrev GraphWellFormed (graphSchema : GraphSchema) (graphRecord : GraphRecord) : Prop :=
  graphWellFormedBool graphSchema graphRecord = true

structure SerializationGraph where
  nodes : List GraphNode
  edges : List GraphEdge
  nodeCounts : List (String × Nat)
  edgeCounts : List (String × Nat)
  deriving Repr, BEq

structure SerializationContract where
  version : Nat
  fixtureId : String
  sourceFixture : String
  graph : SerializationGraph
  graphDigest : String
  nodeCount : Nat
  edgeCount : Nat
  nodeLabelCounts : List (String × Nat)
  edgeLabelCounts : List (String × Nat)
  roundTrips : List (String × Bool)
  observations : List (String × JValue)
  deriving Repr, BEq

def parseGraphNode (value : JValue) : Option GraphNode :=
  match parseExactEntries value ["key", "label", "properties"] with
  | none => none
  | some entries =>
      match parseStringField entries "key", parseStringField entries "label", lookupJ "properties" entries with
      | some key, some label, some propertiesValue =>
          match propertiesValue with
          | JValue.object properties => some { key := key, label := label, properties := properties }
          | _ => none
      | _, _, _ => none

def parseGraphEdge (value : JValue) : Option GraphEdge :=
  match parseExactEntries value ["dst", "label", "property", "src"] with
  | none => none
  | some entries =>
      match parseStringField entries "dst", parseStringField entries "label",
        lookupJ "property" entries, parseStringField entries "src" with
      | some dst, some label, some propertyValue, some src =>
          let property :=
            match propertyValue with
            | JValue.null => none
            | other => some other
          some { dst := dst, label := label, property := property, src := src }
      | _, _, _, _ => none

def parseGraphRecord (value : JValue) : Option GraphRecord :=
  match parseExactEntries value ["nodes", "edges"] with
  | none => none
  | some entries =>
      match lookupJ "nodes" entries, lookupJ "edges" entries with
      | some nodesValue, some edgesValue =>
          match asArrayValue nodesValue, asArrayValue edgesValue with
          | some nodeValues, some edgeValues =>
              match parseListMap parseGraphNode nodeValues, parseListMap parseGraphEdge edgeValues with
              | some nodes, some edges => some { nodes := nodes, edges := edges }
              | _, _ => none
          | _, _ => none
      | _, _ => none

def parseSerializationGraph (value : JValue) : Option SerializationGraph :=
  match parseExactEntries value ["nodes", "edges", "nodeCounts", "edgeCounts"] with
  | none => none
  | some entries =>
      match lookupJ "nodes" entries, lookupJ "edges" entries, lookupJ "nodeCounts" entries,
        lookupJ "edgeCounts" entries with
      | some nodesValue, some edgesValue, some nodeCountsValue, some edgeCountsValue =>
          match asArrayValue nodesValue, asArrayValue edgesValue with
          | some nodeValues, some edgeValues =>
              match parseListMap parseGraphNode nodeValues, parseListMap parseGraphEdge edgeValues,
                parseCountEntries nodeCountsValue, parseCountEntries edgeCountsValue with
              | some nodes, some edges, some nodeCounts, some edgeCounts =>
                  some { nodes := nodes, edges := edges, nodeCounts := nodeCounts, edgeCounts := edgeCounts }
              | _, _, _, _ => none
          | _, _ => none
      | _, _, _, _ => none

def parseRoundTripEntry (value : JValue) : Option (String × Bool) :=
  match parseExactEntries value ["id", "equal"] with
  | none => none
  | some entries =>
      match parseStringField entries "id", lookupJ "equal" entries with
      | some idValue, some equalValue =>
          match asBoolValue equalValue with
          | some flag => some (idValue, flag)
          | none => none
      | _, _ => none

def parseSerializationContract (value : JValue) : Option SerializationContract :=
  match parseExactEntries value [
    "version", "fixtureId", "sourceFixture", "graph", "graphDigest", "nodeCount", "edgeCount",
    "nodeLabelCounts", "edgeLabelCounts", "roundTrips", "observations"
  ] with
  | none => none
  | some entries =>
      match parseNatField entries "version", parseStringField entries "fixtureId",
        parseStringField entries "sourceFixture", lookupJ "graph" entries,
        parseStringField entries "graphDigest", parseNatField entries "nodeCount",
        parseNatField entries "edgeCount", lookupJ "nodeLabelCounts" entries,
        lookupJ "edgeLabelCounts" entries, lookupJ "roundTrips" entries,
        lookupJ "observations" entries with
      | some version, some fixtureId, some sourceFixture, some graphValue, some graphDigest,
        some nodeCount, some edgeCount, some nodeLabelCountsValue, some edgeLabelCountsValue,
        some roundTripsValue, some observationsValue =>
          match parseSerializationGraph graphValue, parseCountEntries nodeLabelCountsValue,
            parseCountEntries edgeLabelCountsValue, asArrayValue roundTripsValue with
          | some graph, some nodeLabelCounts, some edgeLabelCounts, some roundTripValues =>
              match parseListMap parseRoundTripEntry roundTripValues with
              | some roundTrips =>
                  match observationsValue with
                  | JValue.object observations =>
                      some {
                        version := version,
                        fixtureId := fixtureId,
                        sourceFixture := sourceFixture,
                        graph := graph,
                        graphDigest := graphDigest,
                        nodeCount := nodeCount,
                        edgeCount := edgeCount,
                        nodeLabelCounts := nodeLabelCounts,
                        edgeLabelCounts := edgeLabelCounts,
                        roundTrips := roundTrips,
                        observations := observations
                      }
                  | _ => none
              | none => none
          | _, _, _, _ => none
      | _, _, _, _, _, _, _, _, _, _, _ => none

def insertCountEntry (entry : String × Nat) (entries : List (String × Nat)) : List (String × Nat) :=
  match entries with
  | [] => [entry]
  | head :: tail => if entry.1 < head.1 then entry :: head :: tail else head :: insertCountEntry entry tail

def sortCountEntries (entries : List (String × Nat)) : List (String × Nat) :=
  match entries with
  | [] => []
  | head :: tail => insertCountEntry head (sortCountEntries tail)

def countMapMatches (entries : List (String × Nat)) (labels : List String) : Bool :=
  sortCountEntries entries == countsOfLabels labels

def expectedRoundTrips : List (String × Bool) :=
  [
    ("graphml", true),
    ("graphson", true),
    ("neo4jcsv", true),
    ("sarif", true),
    ("slice-dataflow-json", true),
    ("slice-usage-json", true),
    ("vectors-json", true)
  ]

def lookupObservation (observations : List (String × JValue)) (key : String) : Option JValue :=
  lookupJ key observations

def stringsEqual (value : JValue) (expected : List String) : Bool :=
  match asStringList value with
  | some items => items == expected
  | none => false

def boolValueEqual (value : JValue) (expected : Bool) : Bool :=
  match asBoolValue value with
  | some flag => flag == expected
  | none => false

def intValueEqual (value : JValue) (expected : Nat) : Bool :=
  match asIntValue value with
  | some number => number == Int.ofNat expected
  | none => false

def sarifObservationValid (value : JValue) : Bool :=
  match value with
  | JValue.object entries =>
      fieldKeysExact entries ["resultCount", "ruleCount", "runCount", "schema", "version"] &&
        (match lookupJ "resultCount" entries with | some item => intValueEqual item 1 | none => false) &&
        (match lookupJ "ruleCount" entries with | some item => intValueEqual item 1 | none => false) &&
        (match lookupJ "runCount" entries with | some item => intValueEqual item 1 | none => false) &&
        (match lookupJ "schema" entries with
         | some (JValue.string text) =>
             text == "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json"
         | _ => false) &&
        (match lookupJ "version" entries with
         | some (JValue.string text) => text == "2.1.0"
         | _ => false)
  | _ => false

def dotFilesForIndex (index : Nat) : List String :=
  ["ast", "cfg", "cdg", "ddg", "pdg", "cpg"].map (fun suffix => toString index ++ "-" ++ suffix ++ ".dot")

def dotDumpFilesUpTo (count : Nat) : List String :=
  let rec gather (index : Nat) (remaining : Nat) (acc : List String) : List String :=
    match remaining with
    | 0 => acc
    | remainingNext + 1 => gather (index + 1) remainingNext (acc ++ dotFilesForIndex index)
  sortStringsInsert (gather 0 count [])

def stringCharLength (text : String) : Nat :=
  text.toList.length

def neo4jFileNameValid (name : String) : Bool :=
  let startsNodes := stringStartsWith "nodes_" name
  let startsEdges := stringStartsWith "edges_" name
  let prefixLength := if startsNodes then 6 else 5
  let endsData := stringEndsWith "_data.csv" name
  let endsHeader := stringEndsWith "_header.csv" name
  let endsCypher := stringEndsWith "_cypher.csv" name
  let suffixLength := if endsData then 9 else 11
  (startsNodes || startsEdges) && (endsData || endsHeader || endsCypher) &&
    stringCharLength name >= prefixLength + suffixLength + 1

def validNeo4jFiles (files : List String) : Bool :=
  files.length >= 2 &&
    isStrictSorted files &&
    files.all neo4jFileNameValid &&
    files.any (fun name => stringEndsWith "_header.csv" name) &&
    files.any (fun name => stringEndsWith "_data.csv" name)

def observationsValid (contract : SerializationContract) : Bool :=
  let observations := contract.observations
  keysSetEqual observations [
    "binaryRoundTrip", "dotDumpFiles", "dotFlatgraphFiles", "graphmlFiles", "graphsonFiles",
    "neo4jcsvFiles", "sarif", "sliceDataflowKeys", "sliceUsageKeys", "vectorsKeys"
  ] &&
    (match lookupObservation observations "binaryRoundTrip" with
     | some value => boolValueEqual value true
     | none => false) &&
    (match lookupObservation observations "dotFlatgraphFiles" with
     | some value => stringsEqual value ["export.dot"]
     | none => false) &&
    (match lookupObservation observations "graphmlFiles" with
     | some value => stringsEqual value ["export.xml"]
     | none => false) &&
    (match lookupObservation observations "graphsonFiles" with
     | some value => stringsEqual value ["export.json"]
     | none => false) &&
    (match lookupObservation observations "sarif" with
     | some value => sarifObservationValid value
     | none => false) &&
    (match lookupObservation observations "sliceDataflowKeys" with
     | some value => stringsEqual value ["$type", "edges", "nodes"]
     | none => false) &&
    (match lookupObservation observations "sliceUsageKeys" with
     | some value => stringsEqual value ["$type", "objectSlices", "userDefinedTypes"]
     | none => false) &&
    (match lookupObservation observations "vectorsKeys" with
     | some value => stringsEqual value ["edges", "objects", "vectors"]
     | none => false) &&
    (match lookupObservation observations "dotDumpFiles" with
     | some value =>
         let methodCount :=
           match contract.graph.nodeCounts.find? (fun entry => entry.1 == "METHOD") with
           | none => 0
           | some entry => entry.2
         stringsEqual value (dotDumpFilesUpTo methodCount)
     | none => false) &&
    (match lookupObservation observations "neo4jcsvFiles" with
     | some value =>
         match asStringList value with
         | some files => validNeo4jFiles files
         | none => false
     | none => false)

def serializationContractWellFormedBool (graphSchema : GraphSchema) (contract : SerializationContract) : Bool :=
  let graphRecord : GraphRecord := { nodes := contract.graph.nodes, edges := contract.graph.edges }
  contract.version == 1 &&
    contract.fixtureId == "serialization-oracle" &&
    contract.sourceFixture == "cli/fixtures/flow/flow.c" &&
    graphWellFormedBool graphSchema graphRecord &&
    countMapMatches contract.graph.nodeCounts (contract.graph.nodes.map (fun node => node.label)) &&
    countMapMatches contract.graph.edgeCounts (contract.graph.edges.map (fun edge => edge.label)) &&
    isHex64 contract.graphDigest &&
    contract.nodeCount == contract.graph.nodes.length &&
    contract.edgeCount == contract.graph.edges.length &&
    countMapMatches contract.nodeLabelCounts (contract.graph.nodes.map (fun node => node.label)) &&
    countMapMatches contract.edgeLabelCounts (contract.graph.edges.map (fun edge => edge.label)) &&
    contract.roundTrips == expectedRoundTrips &&
    observationsValid contract

abbrev SerializationContractWellFormed (graphSchema : GraphSchema) (contract : SerializationContract) : Prop :=
  serializationContractWellFormedBool graphSchema contract = true

def isAsciiWhitespace (character : Char) : Bool :=
  character == ' ' || character == '\t' || character == '\n' ||
    character == Char.ofNat 11 || character == Char.ofNat 12 || character == '\r'

def collapseWhitespaceText (text : String) : String :=
  let rec gather (characters : List Char) (previousWhitespace : Bool) (acc : List Char) : List Char :=
    match characters with
    | [] => acc.reverse
    | character :: rest =>
        if isAsciiWhitespace character then
          if previousWhitespace then gather rest true acc
          else gather rest true (' ' :: acc)
        else gather rest false (character :: acc)
  String.ofList (gather text.toList false [])

mutual
  def normalizeComparableValue (collapse : Bool) : JValue → JValue
    | JValue.string text => JValue.string (if collapse then collapseWhitespaceText text else text)
    | JValue.array items => JValue.array (normalizeComparableValues collapse items)
    | other => other

  def normalizeComparableValues (collapse : Bool) : List JValue → List JValue
    | [] => []
    | head :: tail => normalizeComparableValue collapse head :: normalizeComparableValues collapse tail
end

def normalizeEdgeProperty (collapse dropEmpty : Bool) : Option JValue → Option JValue
  | none => none
  | some value =>
      match value with
      | JValue.string text =>
          if collapse then some (JValue.string (collapseWhitespaceText text))
          else if dropEmpty && text == "" then none
          else some (JValue.string text)
      | other => some other

structure Normalization where
  collapseWhitespace : Bool
  dropOverlays : Bool
  dropEmptyStrings : Bool
  deriving Repr, BEq

structure ProjectedEdge where
  srcPayload : String
  dstPayload : String
  label : String
  property : Option JValue
  deriving Repr, BEq

structure LabelCounts where
  nodeCounts : List (String × Nat)
  edgeCounts : List (String × Nat)
  deriving Repr, BEq

structure ProjectedGraph where
  nodePayloads : List String
  edges : List ProjectedEdge
  nodeCount : Nat
  edgeCount : Nat
  labelCounts : LabelCounts
  deriving Repr, BEq

def labelCounts (graphRecord : GraphRecord) : LabelCounts :=
  {
    nodeCounts := countsOfLabels (graphRecord.nodes.map (fun node => node.label)),
    edgeCounts := countsOfLabels (graphRecord.edges.map (fun edge => edge.label))
  }

def normalizeNodeProperties (normalization : Normalization) (node : GraphNode) : List (String × JValue) :=
  let filtered := node.properties.filter (fun entry =>
    !(normalization.dropOverlays && node.label == "META_DATA" && entry.1 == "OVERLAYS") &&
      !(normalization.dropEmptyStrings &&
        (match entry.2 with | JValue.string text => text == "" | _ => false)))
  (sortJEntries filtered).map (fun entry =>
    (entry.1, normalizeComparableValue normalization.collapseWhitespace entry.2))

def projectedNodePayload (normalization : Normalization) (node : GraphNode) : String :=
  canonicalJson (JValue.object [
    ("label", JValue.string node.label),
    ("properties", JValue.object (normalizeNodeProperties normalization node))
  ])

def projectEdge (normalization : Normalization) (nodes : List GraphNode) (edge : GraphEdge) : Option ProjectedEdge :=
  match lookupGraphNodeByKey nodes edge.src, lookupGraphNodeByKey nodes edge.dst with
  | some sourceNode, some targetNode =>
      some {
        srcPayload := projectedNodePayload normalization sourceNode,
        dstPayload := projectedNodePayload normalization targetNode,
        label := edge.label,
        property := normalizeEdgeProperty normalization.collapseWhitespace normalization.dropEmptyStrings edge.property
      }
  | _, _ => none

def projectEdges (normalization : Normalization) (nodes : List GraphNode) (edges : List GraphEdge) :
    Option (List ProjectedEdge) :=
  match edges with
  | [] => some []
  | head :: tail =>
      match projectEdge normalization nodes head, projectEdges normalization nodes tail with
      | some projectedHead, some projectedTail => some (projectedHead :: projectedTail)
      | _, _ => none

def projectedEdgeJson (edge : ProjectedEdge) : JValue :=
  JValue.object [
    ("dstPayload", JValue.string edge.dstPayload),
    ("label", JValue.string edge.label),
    ("property", match edge.property with | none => JValue.null | some value => value),
    ("srcPayload", JValue.string edge.srcPayload)
  ]

def projectedEdgeText (edge : ProjectedEdge) : String :=
  canonicalJson (projectedEdgeJson edge)

def insertProjectedEdge (edge : ProjectedEdge) (edges : List ProjectedEdge) : List ProjectedEdge :=
  match edges with
  | [] => [edge]
  | head :: tail =>
      if projectedEdgeText edge < projectedEdgeText head then edge :: head :: tail
      else head :: insertProjectedEdge edge tail

def sortProjectedEdges (edges : List ProjectedEdge) : List ProjectedEdge :=
  match edges with
  | [] => []
  | head :: tail => insertProjectedEdge head (sortProjectedEdges tail)

def projectGraph (normalization : Normalization) (graphRecord : GraphRecord) : Option ProjectedGraph :=
  match projectEdges normalization graphRecord.nodes graphRecord.edges with
  | none => none
  | some projectedEdges =>
      some {
        nodePayloads := sortStringsInsert (graphRecord.nodes.map (projectedNodePayload normalization)),
        edges := sortProjectedEdges projectedEdges,
        nodeCount := graphRecord.nodes.length,
        edgeCount := graphRecord.edges.length,
        labelCounts := labelCounts graphRecord
      }

structure RuntimeFormat where
  id : String
  collapseWhitespace : Bool
  dropOverlays : Bool
  dropEmptyStrings : Bool
  observedGraph : GraphRecord
  deriving Repr, BEq

structure RuntimeObservation where
  version : Nat
  fixturePath : String
  fixtureSha256 : String
  sourceGraph : GraphRecord
  formats : List RuntimeFormat
  deriving Repr, BEq

def parseRuntimeFormat (value : JValue) : Option RuntimeFormat :=
  match value with
  | JValue.object entries =>
      if listKeys entries != ["id", "collapseWhitespace", "dropOverlays", "dropEmptyStrings", "observedGraph"] then none
      else
        match parseStringField entries "id", lookupJ "collapseWhitespace" entries,
          lookupJ "dropOverlays" entries, lookupJ "dropEmptyStrings" entries,
          lookupJ "observedGraph" entries with
        | some idValue, some collapseValue, some overlaysValue, some emptyValue, some graphValue =>
            match asBoolValue collapseValue, asBoolValue overlaysValue, asBoolValue emptyValue,
              parseGraphRecord graphValue with
            | some collapseWhitespace, some dropOverlays, some dropEmptyStrings, some observedGraph =>
                some {
                  id := idValue,
                  collapseWhitespace := collapseWhitespace,
                  dropOverlays := dropOverlays,
                  dropEmptyStrings := dropEmptyStrings,
                  observedGraph := observedGraph
                }
            | _, _, _, _ => none
        | _, _, _, _, _ => none
  | _ => none

def parseRuntimeObservation (value : JValue) : Option RuntimeObservation :=
  match value with
  | JValue.object entries =>
      if listKeys entries != ["version", "fixturePath", "fixtureSha256", "sourceGraph", "formats"] then none
      else
        match parseNatField entries "version", parseStringField entries "fixturePath",
          parseStringField entries "fixtureSha256", lookupJ "sourceGraph" entries,
          lookupJ "formats" entries with
        | some version, some fixturePath, some fixtureSha256, some sourceValue, some formatsValue =>
            match parseGraphRecord sourceValue, asArrayValue formatsValue with
            | some sourceGraph, some formatValues =>
                match parseListMap parseRuntimeFormat formatValues with
                | some formats => some {
                    version := version,
                    fixturePath := fixturePath,
                    fixtureSha256 := fixtureSha256,
                    sourceGraph := sourceGraph,
                    formats := formats
                  }
                | none => none
            | _, _ => none
        | _, _, _, _, _ => none
  | _ => none

def expectedRuntimeFormat (idValue : String) : Option (Bool × Bool × Bool) :=
  match idValue with
  | "cpg-binary" => some (false, false, false)
  | "graphml" => some (true, true, false)
  | "graphson" => some (false, false, false)
  | "neo4jcsv" => some (false, false, true)
  | _ => none

def projectedGraphEndpointMembership (projectedGraph : ProjectedGraph) : Bool :=
  projectedGraph.edges.all (fun edge =>
    listContains edge.srcPayload projectedGraph.nodePayloads &&
      listContains edge.dstPayload projectedGraph.nodePayloads)

def stringListsEqual (leftItems rightItems : List String) : Bool :=
  match leftItems, rightItems with
  | [], [] => true
  | leftHead :: leftTail, rightHead :: rightTail =>
      leftHead == rightHead && stringListsEqual leftTail rightTail
  | _, _ => false

def countListsEqual (leftItems rightItems : List (String × Nat)) : Bool :=
  match leftItems, rightItems with
  | [], [] => true
  | leftHead :: leftTail, rightHead :: rightTail =>
      leftHead.1 == rightHead.1 && leftHead.2 == rightHead.2 && countListsEqual leftTail rightTail
  | _, _ => false

def labelCountsEqual (leftCounts rightCounts : LabelCounts) : Bool :=
  countListsEqual leftCounts.nodeCounts rightCounts.nodeCounts &&
    countListsEqual leftCounts.edgeCounts rightCounts.edgeCounts

def projectedEdgeEqual (leftEdge rightEdge : ProjectedEdge) : Bool :=
  leftEdge.srcPayload == rightEdge.srcPayload &&
    leftEdge.dstPayload == rightEdge.dstPayload &&
    leftEdge.label == rightEdge.label &&
    (match leftEdge.property, rightEdge.property with
     | none, none => true
     | some leftValue, some rightValue => jValueEqual leftValue rightValue
     | _, _ => false)

def projectedEdgesEqual (leftEdges rightEdges : List ProjectedEdge) : Bool :=
  match leftEdges, rightEdges with
  | [], [] => true
  | leftHead :: leftTail, rightHead :: rightTail =>
      projectedEdgeEqual leftHead rightHead && projectedEdgesEqual leftTail rightTail
  | _, _ => false

def projectedGraphEqual (leftGraph rightGraph : ProjectedGraph) : Bool :=
  stringListsEqual leftGraph.nodePayloads rightGraph.nodePayloads &&
    projectedEdgesEqual leftGraph.edges rightGraph.edges &&
    leftGraph.nodeCount == rightGraph.nodeCount &&
    leftGraph.edgeCount == rightGraph.edgeCount &&
    labelCountsEqual leftGraph.labelCounts rightGraph.labelCounts

def graphNodeEqual (leftNode rightNode : GraphNode) : Bool :=
  leftNode.key == rightNode.key && leftNode.label == rightNode.label &&
    jEntriesEqual leftNode.properties rightNode.properties

def graphEdgeEqual (leftEdge rightEdge : GraphEdge) : Bool :=
  leftEdge.dst == rightEdge.dst && leftEdge.label == rightEdge.label &&
    leftEdge.src == rightEdge.src &&
    (match leftEdge.property, rightEdge.property with
     | none, none => true
     | some leftValue, some rightValue => jValueEqual leftValue rightValue
     | _, _ => false)

def graphNodeListEqual (leftNodes rightNodes : List GraphNode) : Bool :=
  match leftNodes, rightNodes with
  | [], [] => true
  | leftHead :: leftTail, rightHead :: rightTail =>
      graphNodeEqual leftHead rightHead && graphNodeListEqual leftTail rightTail
  | _, _ => false

def graphEdgeListEqual (leftEdges rightEdges : List GraphEdge) : Bool :=
  match leftEdges, rightEdges with
  | [], [] => true
  | leftHead :: leftTail, rightHead :: rightTail =>
      graphEdgeEqual leftHead rightHead && graphEdgeListEqual leftTail rightTail
  | _, _ => false

def graphRecordEqual (leftGraph rightGraph : GraphRecord) : Bool :=
  graphNodeListEqual leftGraph.nodes rightGraph.nodes && graphEdgeListEqual leftGraph.edges rightGraph.edges

def runtimeFormatProjectionValid (sourceGraph : GraphRecord) (format : RuntimeFormat) : Bool :=
  let normalization : Normalization := {
    collapseWhitespace := format.collapseWhitespace,
    dropOverlays := format.dropOverlays,
    dropEmptyStrings := format.dropEmptyStrings
  }
  match projectGraph normalization sourceGraph, projectGraph normalization format.observedGraph with
  | some sourceProjected, some observedProjected =>
      projectedGraphEqual sourceProjected observedProjected &&
        sourceProjected.nodeCount == sourceGraph.nodes.length &&
        sourceProjected.edgeCount == sourceGraph.edges.length &&
        labelCountsEqual sourceProjected.labelCounts (labelCounts sourceGraph) &&
        observedProjected.nodeCount == format.observedGraph.nodes.length &&
        observedProjected.edgeCount == format.observedGraph.edges.length &&
        labelCountsEqual observedProjected.labelCounts (labelCounts format.observedGraph) &&
        projectedGraphEndpointMembership sourceProjected &&
        projectedGraphEndpointMembership observedProjected
  | _, _ => false

def runtimeObservationStructureValid (data : RuntimeObservation) : Bool :=
  data.version == 1 &&
    data.fixturePath == "guardrails/contracts/cli/fixtures/flow/flow.c" &&
    isHex64 data.fixtureSha256 &&
    data.formats.length == 4 &&
    data.formats.all (fun format =>
      match expectedRuntimeFormat format.id with
      | none => false
      | some flags =>
          let (collapse, overlays, empty) := flags
          format.collapseWhitespace == collapse && format.dropOverlays == overlays &&
            format.dropEmptyStrings == empty) &&
    (match data.formats with
     | [first, second, third, fourth] =>
         first.id == "cpg-binary" && second.id == "graphml" && third.id == "graphson" &&
           fourth.id == "neo4jcsv"
     | _ => false)

def runtimeObservationProjectionValid (data : RuntimeObservation) : Bool :=
  match data.formats with
  | [first, second, third, fourth] =>
      runtimeFormatProjectionValid data.sourceGraph first &&
        runtimeFormatProjectionValid data.sourceGraph second &&
        runtimeFormatProjectionValid data.sourceGraph third &&
        runtimeFormatProjectionValid data.sourceGraph fourth
  | _ => false

def runtimeObservationWellFormedBool (data : RuntimeObservation) : Bool :=
  runtimeObservationStructureValid data && runtimeObservationProjectionValid data

def runtimeCanonicalRoundtripBool (data : RuntimeObservation) : Bool :=
  let checkGraph (graphRecord : GraphRecord) : Bool :=
    let canonical := canonicalizeGraph graphRecord
    match decodeGraph (encodeGraph canonical) with
    | none => false
    | some decoded => graphRecordEqual decoded canonical
  checkGraph data.sourceGraph && data.formats.all (fun format => checkGraph format.observedGraph)

theorem listContains_eq_decide_mem (item : String) (items : List String) :
    listContains item items = decide (item ∈ items) := by
  induction items with
  | nil => rfl
  | cons head tail inductionHypothesis =>
      by_cases headEq : head = item
      · subst headEq
        simp [listContains]
      · have beqFalse : (head == item) = false := by simp [headEq]
        have itemHeadNe : item ≠ head := fun equality => headEq equality.symm
        change ((head == item) || listContains item tail) = decide (item ∈ head :: tail)
        rw [beqFalse, inductionHypothesis]
        simp [itemHeadNe, List.mem_cons]

theorem mem_insertPairString_of_mem (item newItem : String) (items : List String)
    (hmem : item ∈ items) : item ∈ insertPairString newItem items := by
  induction items generalizing item with
  | nil => cases hmem
  | cons head tail inductionHypothesis =>
      simp only [List.mem_cons] at hmem
      unfold insertPairString
      by_cases hlt : newItem < head
      · simp only [hlt, ite_true, List.mem_cons]
        rcases hmem with headEq | htail
        · rw [headEq]
          exact Or.inr (Or.inl rfl)
        · exact Or.inr (Or.inr htail)
      · simp only [hlt, ite_false, List.mem_cons]
        rcases hmem with headEq | htail
        · rw [headEq]
          exact Or.inl rfl
        · exact Or.inr (inductionHypothesis item htail)

theorem mem_insertPairString_self (item : String) (items : List String) :
    item ∈ insertPairString item items := by
  induction items with
  | nil => simp [insertPairString]
  | cons head tail inductionHypothesis =>
      unfold insertPairString
      by_cases hlt : item < head
      · simp [hlt]
      · simp [hlt, inductionHypothesis]

theorem mem_sortStringsInsert_of_mem (item : String) (items : List String)
    (hmem : item ∈ items) : item ∈ sortStringsInsert items := by
  induction items generalizing item with
  | nil => cases hmem
  | cons head tail inductionHypothesis =>
      simp only [List.mem_cons] at hmem
      simp only [sortStringsInsert]
      rcases hmem with headEq | htail
      · rw [headEq]
        exact mem_insertPairString_self head (sortStringsInsert tail)
      · exact mem_insertPairString_of_mem item head (sortStringsInsert tail) (inductionHypothesis item htail)

theorem mem_insertProjectedEdge_of_mem (edge newEdge : ProjectedEdge) (edges : List ProjectedEdge)
    (hmem : edge ∈ edges) : edge ∈ insertProjectedEdge newEdge edges := by
  induction edges generalizing edge with
  | nil => cases hmem
  | cons head tail inductionHypothesis =>
      simp only [List.mem_cons] at hmem
      unfold insertProjectedEdge
      by_cases hlt : projectedEdgeText newEdge < projectedEdgeText head
      · simp only [hlt, ite_true, List.mem_cons]
        rcases hmem with headEq | htail
        · rw [headEq]
          exact Or.inr (Or.inl rfl)
        · exact Or.inr (Or.inr htail)
      · simp only [hlt, ite_false, List.mem_cons]
        rcases hmem with headEq | htail
        · rw [headEq]
          exact Or.inl rfl
        · exact Or.inr (inductionHypothesis edge htail)

theorem mem_of_mem_insertProjectedEdge (item newEdge : ProjectedEdge) (edges : List ProjectedEdge)
    (hmem : item ∈ insertProjectedEdge newEdge edges) : item = newEdge ∨ item ∈ edges := by
  induction edges with
  | nil =>
      simp [insertProjectedEdge] at hmem
      left
      exact hmem
  | cons head tail inductionHypothesis =>
      unfold insertProjectedEdge at hmem
      by_cases hlt : projectedEdgeText newEdge < projectedEdgeText head
      · simp only [hlt, ite_true, List.mem_cons] at hmem
        rcases hmem with newMem | restMem
        · left
          exact newMem
        · right
          simp only [List.mem_cons]
          rcases restMem with headMem | tailMem
          · left
            exact headMem
          · right
            exact tailMem
      · simp only [hlt, ite_false, List.mem_cons] at hmem
        rcases hmem with headMem | restMem
        · right
          simp [headMem]
        · rcases inductionHypothesis restMem with newMem | tailMem
          · left
            exact newMem
          · right
            simp [tailMem]

theorem mem_of_mem_sortProjectedEdges (item : ProjectedEdge) (edges : List ProjectedEdge)
    (hmem : item ∈ sortProjectedEdges edges) : item ∈ edges := by
  induction edges with
  | nil => simp [sortProjectedEdges] at hmem
  | cons head tail inductionHypothesis =>
      simp only [sortProjectedEdges] at hmem
      rcases mem_of_mem_insertProjectedEdge item head (sortProjectedEdges tail) hmem with headMem | tailMem
      · simp only [List.mem_cons]
        left
        exact headMem
      · simp only [List.mem_cons]
        right
        exact inductionHypothesis tailMem

theorem mem_sortProjectedEdges_of_mem (edge : ProjectedEdge) (edges : List ProjectedEdge)
    (hmem : edge ∈ edges) : edge ∈ sortProjectedEdges edges := by
  induction edges generalizing edge with
  | nil => cases hmem
  | cons head tail inductionHypothesis =>
      simp only [List.mem_cons] at hmem
      simp only [sortProjectedEdges]
      rcases hmem with headEq | htail
      · rw [headEq]
        have hself : head ∈ insertProjectedEdge head (sortProjectedEdges tail) := by
          induction sortProjectedEdges tail with
          | nil => simp [insertProjectedEdge]
          | cons next remaining ih =>
              unfold insertProjectedEdge
              by_cases hlt : projectedEdgeText head < projectedEdgeText next
              · simp [hlt]
              · simp [hlt, ih]
        exact hself
      · exact mem_insertProjectedEdge_of_mem edge head (sortProjectedEdges tail) (inductionHypothesis edge htail)

theorem lookupGraphNodeByKey_isSome_of_mem (nodes : List GraphNode) (node : GraphNode) (key : String)
    (hmem : node ∈ nodes) (hkey : node.key = key) :
    (lookupGraphNodeByKey nodes key).isSome = true := by
  induction nodes with
  | nil => cases hmem
  | cons head tail inductionHypothesis =>
      simp only [List.mem_cons] at hmem
      rcases hmem with headEq | htail
      · have headKey : head.key = key := by rw [← headEq]; exact hkey
        simp [lookupGraphNodeByKey, headKey]
      · by_cases keyEq : head.key = key
        · simp [lookupGraphNodeByKey, keyEq]
        · simp [lookupGraphNodeByKey, keyEq, inductionHypothesis htail]

theorem projectEdges_exists (normalization : Normalization) (nodes : List GraphNode) (edges : List GraphEdge)
    (h : ∀ edge ∈ edges, ∃ projectedEdge, projectEdge normalization nodes edge = some projectedEdge) :
    ∃ projectedEdges, projectEdges normalization nodes edges = some projectedEdges := by
  induction edges with
  | nil => exact ⟨[], rfl⟩
  | cons head tail inductionHypothesis =>
      obtain ⟨projectedHead, projectedHeadEq⟩ := h head (by simp)
      have htail : ∀ edge ∈ tail, ∃ projectedEdge, projectEdge normalization nodes edge = some projectedEdge :=
        fun edge hedge => h edge (by simp [hedge])
      obtain ⟨projectedTail, projectedTailEq⟩ := inductionHypothesis htail
      exact ⟨projectedHead :: projectedTail, by simp [projectEdges, projectedHeadEq, projectedTailEq]⟩

theorem projectEdge_exists_of_lookups (normalization : Normalization) (nodes : List GraphNode)
    (edge : GraphEdge) (sourceNode targetNode : GraphNode)
    (sourceLookup : lookupGraphNodeByKey nodes edge.src = some sourceNode)
    (targetLookup : lookupGraphNodeByKey nodes edge.dst = some targetNode) :
    ∃ projectedEdge, projectEdge normalization nodes edge = some projectedEdge := by
  refine ⟨{
    srcPayload := projectedNodePayload normalization sourceNode,
    dstPayload := projectedNodePayload normalization targetNode,
    label := edge.label,
    property := normalizeEdgeProperty normalization.collapseWhitespace normalization.dropEmptyStrings edge.property
  }, ?_⟩
  simp [projectEdge, sourceLookup, targetLookup]

theorem projectedNodePayload_mem_of_lookup (normalization : Normalization) (nodes : List GraphNode)
    (key : String) (node : GraphNode) (hlookup : lookupGraphNodeByKey nodes key = some node) :
    projectedNodePayload normalization node ∈
      sortStringsInsert (nodes.map (fun item => projectedNodePayload normalization item)) := by
  apply mem_sortStringsInsert_of_mem
  induction nodes with
  | nil => simp [lookupGraphNodeByKey] at hlookup
  | cons head tail inductionHypothesis =>
      simp only [List.map_cons, List.mem_cons]
      by_cases headEq : head.key = key
      · simp [lookupGraphNodeByKey, headEq] at hlookup
        left
        rw [hlookup]
      · simp [lookupGraphNodeByKey, headEq] at hlookup
        right
        exact inductionHypothesis hlookup

theorem projectEdge_payload_mem (normalization : Normalization) (nodes : List GraphNode)
    (edge : GraphEdge) (projectedEdge : ProjectedEdge)
    (hproject : projectEdge normalization nodes edge = some projectedEdge) :
    projectedEdge.srcPayload ∈
        sortStringsInsert (nodes.map (fun item => projectedNodePayload normalization item)) ∧
      projectedEdge.dstPayload ∈
        sortStringsInsert (nodes.map (fun item => projectedNodePayload normalization item)) := by
  unfold projectEdge at hproject
  cases sourceLookup : lookupGraphNodeByKey nodes edge.src with
  | none => simp [sourceLookup] at hproject
  | some sourceNode =>
      cases targetLookup : lookupGraphNodeByKey nodes edge.dst with
      | none => simp [sourceLookup, targetLookup] at hproject
      | some targetNode =>
          simp [sourceLookup, targetLookup] at hproject
          subst projectedEdge
          constructor
          · exact projectedNodePayload_mem_of_lookup normalization nodes edge.src sourceNode sourceLookup
          · exact projectedNodePayload_mem_of_lookup normalization nodes edge.dst targetNode targetLookup

theorem projectEdges_some_mem (normalization : Normalization) (nodes : List GraphNode)
    (edges : List GraphEdge) (projectedEdges : List ProjectedEdge)
    (hproject : projectEdges normalization nodes edges = some projectedEdges)
    (projectedEdge : ProjectedEdge) (hmem : projectedEdge ∈ projectedEdges) :
    ∃ originalEdge ∈ edges, projectEdge normalization nodes originalEdge = some projectedEdge := by
  induction edges generalizing projectedEdges with
  | nil =>
      simp [projectEdges] at hproject
      subst projectedEdges
      cases hmem
  | cons head tail inductionHypothesis =>
      unfold projectEdges at hproject
      cases headProjection : projectEdge normalization nodes head with
      | none => simp [headProjection] at hproject
      | some projectedHead =>
          cases tailProjection : projectEdges normalization nodes tail with
          | none => simp [headProjection, tailProjection] at hproject
          | some projectedTail =>
              simp [headProjection, tailProjection] at hproject
              have equality : projectedEdges = projectedHead :: projectedTail := hproject.symm
              rw [equality] at hmem
              simp only [List.mem_cons] at hmem
              rcases hmem with headMem | htail
              · rw [headMem]
                exact ⟨head, by simp, headProjection⟩
              · obtain ⟨originalEdge, originalMem, originalProjection⟩ :=
                  inductionHypothesis projectedTail tailProjection htail
                exact ⟨originalEdge, by simp [originalMem], originalProjection⟩

namespace Serialization

theorem projection_preserves_endpoints
    (normalization : Normalization) (graphRecord : GraphRecord)
    (endpointClosed : GraphEndpointClosed graphRecord) :
    ∃ projectedGraph : ProjectedGraph,
      projectGraph normalization graphRecord = some projectedGraph ∧
      projectedGraph.nodeCount = graphRecord.nodes.length ∧
      projectedGraph.edgeCount = graphRecord.edges.length ∧
      projectedGraph.labelCounts = labelCounts graphRecord ∧
      projectedGraph.edges.all (fun edge =>
        decide (Membership.mem projectedGraph.nodePayloads edge.srcPayload) &&
        decide (Membership.mem projectedGraph.nodePayloads edge.dstPayload)) = true := by
  rcases endpointClosed with ⟨endpointExists, _duplicateConsistent⟩
  have edgeProjectable : ∀ edge ∈ graphRecord.edges,
      ∃ projectedEdge, projectEdge normalization graphRecord.nodes edge = some projectedEdge := by
    intro edge hedge
    rcases endpointExists edge hedge with ⟨⟨sourceNode, sourceMem, sourceKey⟩, ⟨targetNode, targetMem, targetKey⟩⟩
    have sourceLookupSome := lookupGraphNodeByKey_isSome_of_mem graphRecord.nodes sourceNode edge.src sourceMem sourceKey
    have targetLookupSome := lookupGraphNodeByKey_isSome_of_mem graphRecord.nodes targetNode edge.dst targetMem targetKey
    cases sourceLookup : lookupGraphNodeByKey graphRecord.nodes edge.src with
    | none => simp [sourceLookup] at sourceLookupSome
    | some foundSource =>
        cases targetLookup : lookupGraphNodeByKey graphRecord.nodes edge.dst with
        | none => simp [targetLookup] at targetLookupSome
        | some foundTarget =>
            exact projectEdge_exists_of_lookups normalization graphRecord.nodes edge foundSource foundTarget
              sourceLookup targetLookup
  obtain ⟨projectedEdges, projectedEdgesEq⟩ := projectEdges_exists normalization graphRecord.nodes graphRecord.edges edgeProjectable
  let projectedGraph : ProjectedGraph := {
    nodePayloads := sortStringsInsert (graphRecord.nodes.map (projectedNodePayload normalization)),
    edges := sortProjectedEdges projectedEdges,
    nodeCount := graphRecord.nodes.length,
    edgeCount := graphRecord.edges.length,
    labelCounts := labelCounts graphRecord
  }
  refine ⟨projectedGraph, ?_, rfl, rfl, rfl, ?_⟩
  · simp [projectGraph, projectedEdgesEq, projectedGraph]
  · have allMembership :
        (sortProjectedEdges projectedEdges).all (fun edge =>
          listContains edge.srcPayload projectedGraph.nodePayloads &&
          listContains edge.dstPayload projectedGraph.nodePayloads) = true := by
      apply List.all_eq_true.mpr
      intro edge hedge
      have originalMem := mem_of_mem_sortProjectedEdges edge projectedEdges hedge
      obtain ⟨originalEdge, originalEdgeMem, originalProjection⟩ :=
        projectEdges_some_mem normalization graphRecord.nodes graphRecord.edges projectedEdges projectedEdgesEq
          edge originalMem
      obtain ⟨sourceMembership, targetMembership⟩ :=
        projectEdge_payload_mem normalization graphRecord.nodes originalEdge edge originalProjection
      have sourceMembership' : edge.srcPayload ∈ projectedGraph.nodePayloads := sourceMembership
      have targetMembership' : edge.dstPayload ∈ projectedGraph.nodePayloads := targetMembership
      rw [listContains_eq_decide_mem edge.srcPayload projectedGraph.nodePayloads,
        listContains_eq_decide_mem edge.dstPayload projectedGraph.nodePayloads]
      simp [sourceMembership', targetMembership']
    have rewriteMembership : (fun edge : ProjectedEdge =>
        decide (Membership.mem projectedGraph.nodePayloads edge.srcPayload) &&
        decide (Membership.mem projectedGraph.nodePayloads edge.dstPayload)) =
        (fun edge : ProjectedEdge =>
          listContains edge.srcPayload projectedGraph.nodePayloads &&
          listContains edge.dstPayload projectedGraph.nodePayloads) := by
      funext edge
      rw [listContains_eq_decide_mem edge.srcPayload projectedGraph.nodePayloads,
        listContains_eq_decide_mem edge.dstPayload projectedGraph.nodePayloads]
    rw [rewriteMembership]
    exact allMembership

theorem canonical_roundtrip_preserves_graph
    (graphRecord : GraphRecord) (canonical : GraphRecordCanonical graphRecord) :
    decodeGraph (encodeGraph graphRecord) = some graphRecord := by
  have edgesNonnull : graphRecord.edges.all graphEdgeNonnullBool = true := by
    have allEdges : graphRecordCanonicalBool graphRecord = true := canonical
    unfold graphRecordCanonicalBool at allEdges
    simp only [Bool.and_eq_true] at allEdges
    have edgesCanonical : graphRecord.edges.all graphEdgeCanonicalBool = true := allEdges.1.1.2
    apply List.all_eq_true.mpr
    intro edge hedge
    have edgeCanonical := (List.all_eq_true.mp edgesCanonical) edge hedge
    simp only [graphEdgeCanonicalBool, Bool.and_eq_true] at edgeCanonical
    exact edgeCanonical.1
  exact decodeGraph_encodeGraph_exact graphRecord edgesNonnull

end Serialization

end JoernGuardrails
