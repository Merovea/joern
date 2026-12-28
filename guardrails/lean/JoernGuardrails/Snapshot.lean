import JoernGuardrails.Basic
import JoernGuardrails.Schema

namespace JoernGuardrails

structure NodeRecord where
  key : String
  label : String
  properties : List (String × JValue)
  deriving Repr, BEq

structure EdgeRecord where
  dst : String
  label : String
  property : Option JValue
  src : String
  deriving Repr, BEq

structure Snapshot where
  version : Nat
  id : String
  frontend : String
  language : String
  nodes : List NodeRecord
  edges : List EdgeRecord
  nodeCounts : List (String × Nat)
  edgeCounts : List (String × Nat)
  queryResults : List (String × List String)
  observables : JValue
  dataflowFlows : JValue
  errorInputs : JValue
  deriving Repr, BEq

def parseNodeRecord (value : JValue) : Option NodeRecord :=
  match parseExactEntries value ["key", "label", "properties"] with
  | none => none
  | some entries =>
      match parseStringField entries "key", parseStringField entries "label", lookupJ "properties" entries with
      | some key, some label, some propertiesValue =>
          match propertiesValue with
          | JValue.object properties =>
              some { key := key, label := label, properties := properties }
          | _ => none
      | _, _, _ => none

def parseEdgeRecord (value : JValue) : Option EdgeRecord :=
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

def parseCountEntries (value : JValue) : Option (List (String × Nat)) :=
  match value with
  | JValue.object entries =>
      parseListMap (fun entry =>
        match asIntValue entry.2 with
        | none => none
        | some number => if number >= 0 then some (entry.1, number.toNat) else none) entries
  | _ => none

def parseQueryEntries (value : JValue) : Option (List (String × List String)) :=
  match value with
  | JValue.object entries =>
      parseListMap (fun entry =>
        match asStringList entry.2 with
        | none => none
        | some values => some (entry.1, values)) entries
  | _ => none

def parseSnapshot (value : JValue) : Option Snapshot :=
  match parseExactEntries value [
    "version", "id", "frontend", "language", "nodes", "edges", "nodeCounts", "edgeCounts",
    "queryResults", "observables", "dataflowFlows", "errorInputs"
  ] with
  | none => none
  | some entries =>
      match parseNatField entries "version", parseStringField entries "id",
        parseStringField entries "frontend", parseStringField entries "language",
        lookupJ "nodes" entries, lookupJ "edges" entries, lookupJ "nodeCounts" entries,
        lookupJ "edgeCounts" entries, lookupJ "queryResults" entries,
        lookupJ "observables" entries, lookupJ "dataflowFlows" entries,
        lookupJ "errorInputs" entries with
      | some version, some idValue, some frontend, some language, some nodesValue, some edgesValue,
        some nodeCountsValue, some edgeCountsValue, some queryResultsValue,
        some observables, some dataflowFlows, some errorInputs =>
          match asArrayValue nodesValue, asArrayValue edgesValue with
          | some nodeValues, some edgeValues =>
              match parseListMap parseNodeRecord nodeValues, parseListMap parseEdgeRecord edgeValues,
                parseCountEntries nodeCountsValue, parseCountEntries edgeCountsValue,
                parseQueryEntries queryResultsValue with
              | some nodes, some edges, some nodeCounts, some edgeCounts, some queryResults =>
                  some {
                    version := version,
                    id := idValue,
                    frontend := frontend,
                    language := language,
                    nodes := nodes,
                    edges := edges,
                    nodeCounts := nodeCounts,
                    edgeCounts := edgeCounts,
                    queryResults := queryResults,
                    observables := observables,
                    dataflowFlows := dataflowFlows,
                    errorInputs := errorInputs
                  }
              | _, _, _, _, _ => none
          | _, _ => none
      | _, _, _, _, _, _, _, _, _, _, _, _ => none

def lookupSchemaNodeProperties (graphSchema : GraphSchema) (label : String) : List String :=
  match graphSchema.nodeProperties.find? (fun entry => entry.1 == label) with
  | none => []
  | some entry => entry.2

def lookupPropertyType (graphSchema : GraphSchema) (name : String) : Option PropertyTypeEntry :=
  graphSchema.propertyTypes.find? (fun entry => entry.name == name)

def lookupPropertyDefault (graphSchema : GraphSchema) (name : String) : Option JValue :=
  match graphSchema.propertyDefaults.find? (fun entry => entry.1 == name) with
  | none => none
  | some entry => some entry.2

def lookupEdgeProperty (graphSchema : GraphSchema) (label : String) : Option (Option String) :=
  match graphSchema.edgeProperties.find? (fun entry => entry.1 == label) with
  | none => none
  | some entry => some entry.2

def lookupEdgeEndpointEntry (graphSchema : GraphSchema) (label : String) : Option EdgeEndpointEntry :=
  match graphSchema.edgeEndpoints.edges.find? (fun entry => entry.1 == label) with
  | none => none
  | some entry => some entry.2

def lookupNodeByKey (nodes : List NodeRecord) (key : String) : Option NodeRecord :=
  nodes.find? (fun node => node.key == key)

def lookupQueryValues (queryResults : List (String × List String)) (key : String) : Option (List String) :=
  match queryResults.find? (fun entry => entry.1 == key) with
  | none => none
  | some entry => some entry.2

def startsWithString (prefixText : String) (text : String) : Bool :=
  stringStartsWith prefixText text

def scalarMatchesFormalType (value : JValue) (formalType : String) : Bool :=
  if startsWithString "Bool" formalType then
    match value with
    | JValue.bool _ => true
    | _ => false
  else if startsWithString "Int" formalType || startsWithString "Long" formalType ||
      startsWithString "Short" formalType || startsWithString "Byte" formalType then
    match value with
    | JValue.int _ => true
    | _ => false
  else if startsWithString "String" formalType then
    match value with
    | JValue.string _ => true
    | _ => false
  else if startsWithString "Float" formalType || startsWithString "Double" formalType then
    match value with
    | JValue.int _ => true
    | _ => false
  else if startsWithString "Ref" formalType then
    match value with
    | JValue.int _ => true
    | _ => false
  else
    match value with
    | JValue.null => true
    | _ => false

def propertyValueValid (value : JValue) (typeEntry : PropertyTypeEntry) : Bool :=
  if typeEntry.formalQuantity == "QtyMulti" then
    match value with
    | JValue.array items =>
        items.all (fun item =>
          match item with
          | JValue.null => false
          | other => scalarMatchesFormalType other typeEntry.formalType)
    | _ => false
  else
    match value with
    | JValue.null => false
    | JValue.array _ => false
    | other => scalarMatchesFormalType other typeEntry.formalType

def nodePropertiesValid (graphSchema : GraphSchema) (node : NodeRecord) : Bool :=
  let names := node.properties.map (fun entry => entry.1)
  let allowed := lookupSchemaNodeProperties graphSchema node.label
  let excludedNames := if node.label == "META_DATA" then ["HASH", "ROOT"] else []
  isStrictSorted names &&
    node.properties.all (fun entry =>
      listContains entry.1 allowed &&
        !listContains entry.1 excludedNames &&
        (match lookupPropertyType graphSchema entry.1 with
         | none => false
         | some typeEntry => propertyValueValid entry.2 typeEntry) &&
        (match lookupPropertyDefault graphSchema entry.1 with
         | none => true
         | some defaultValue => entry.2 != defaultValue))

def nodePayloadValue (node : NodeRecord) : JValue :=
  JValue.object [("label", JValue.string node.label), ("properties", JValue.object node.properties)]

def nodePayloadText (node : NodeRecord) : String :=
  canonicalJson (nodePayloadValue node)

def nodeRecordValid (graphSchema : GraphSchema) (node : NodeRecord) : Bool :=
  isHex64 node.key &&
    node.label != "" &&
    listContains node.label graphSchema.nodeTypes &&
    nodePropertiesValid graphSchema node

def duplicateNodePayloadsConsistent (nodes : List NodeRecord) : Bool :=
  nodes.all (fun node =>
    nodes.all (fun other =>
      if node.key == other.key then nodePayloadText node == nodePayloadText other else true))

def nodesValid (graphSchema : GraphSchema) (nodes : List NodeRecord) : Bool :=
  !nodes.isEmpty &&
    nodes.all (nodeRecordValid graphSchema) &&
    duplicateNodePayloadsConsistent nodes &&
    isNondecreasing (nodes.map nodePayloadText)

def edgeRecordJson (edge : EdgeRecord) : JValue :=
  JValue.object [
    ("dst", JValue.string edge.dst),
    ("label", JValue.string edge.label),
    ("property", match edge.property with | none => JValue.null | some value => value),
    ("src", JValue.string edge.src)
  ]

def edgePropertyValid (graphSchema : GraphSchema) (edge : EdgeRecord) : Bool :=
  match lookupEdgeProperty graphSchema edge.label with
  | none =>
      match edge.property with
      | none => true
      | some _ => false
  | some none =>
      match edge.property with
      | none => true
      | some _ => false
  | some (some _) =>
      match edge.property with
      | none => false
      | some value => isScalarJ value

def edgeEndpointPairValid (graphSchema : GraphSchema) (nodes : List NodeRecord) (edge : EdgeRecord) : Bool :=
  match lookupEdgeEndpointEntry graphSchema edge.label, lookupNodeByKey nodes edge.src,
    lookupNodeByKey nodes edge.dst with
  | some metadata, some sourceNode, some targetNode =>
      metadata.pairs.any (fun pair => pair.source == sourceNode.label && pair.target == targetNode.label)
  | _, _, _ => false

def edgeRecordValid (graphSchema : GraphSchema) (nodes : List NodeRecord) (edge : EdgeRecord) : Bool :=
  listContains edge.label graphSchema.edgeTypes &&
    (lookupNodeByKey nodes edge.src).isSome &&
    (lookupNodeByKey nodes edge.dst).isSome &&
    edgeEndpointPairValid graphSchema nodes edge &&
    edgePropertyValid graphSchema edge

def edgesValid (graphSchema : GraphSchema) (nodes : List NodeRecord) (edges : List EdgeRecord) : Bool :=
  !edges.isEmpty &&
    edges.all (edgeRecordValid graphSchema nodes) &&
    isNondecreasing (edges.map (fun edge => canonicalJson (edgeRecordJson edge)))

def sortUniqueAll (items : List String) : List String :=
  match sortStringsInsert items with
  | [] => []
  | head :: tail =>
      let rec gather (previous : String) (remaining : List String) (acc : List String) : List String :=
        match remaining with
        | [] => acc.reverse
        | current :: rest =>
            if current == previous then gather current rest acc
            else gather current rest (current :: acc)
      gather head tail [head]

def countsOfLabels (labels : List String) : List (String × Nat) :=
  let uniqueLabels := sortUniqueAll labels
  uniqueLabels.map (fun label => (label, labels.count label))

def countMapValid (mapEntries : List (String × Nat)) (expected : List (String × Nat)) : Bool :=
  let keys := mapEntries.map (fun entry => entry.1)
  !mapEntries.isEmpty && isStrictSorted keys && mapEntries == expected

def derivedFiles (nodes : List NodeRecord) : List String :=
  sortUniqueNonEmpty (nodes.filterMap (fun node =>
    if node.label == "FILE" then
      match lookupJ "NAME" node.properties with
      | some (JValue.string name) => if name == "" then none else some name
      | _ => none
    else none))

def derivedOverlays (nodes : List NodeRecord) : List String :=
  let overlays := nodes.flatMap (fun node =>
    if node.label == "META_DATA" then
      match lookupJ "OVERLAYS" node.properties with
      | some (JValue.array items) =>
          items.filterMap (fun item =>
            match item with
            | JValue.string text => if text == "" then none else some text
            | _ => none)
      | _ => []
    else [])
  sortUniqueNonEmpty overlays

def derivedTypeFullNames (nodes : List NodeRecord) : List String :=
  sortUniqueNonEmpty (nodes.filterMap (fun node =>
    match lookupJ "TYPE_FULL_NAME" node.properties with
    | some (JValue.string text) => if text == "" then none else some text
    | _ => none))

def queryKeys : List String :=
  ["calls", "files", "identifiers", "literals", "locals", "methods", "overlays", "parameters", "typeDecls", "typeFullNames"]

def queryResultsValid (snapshot : Snapshot) : Bool :=
  let keys := snapshot.queryResults.map (fun entry => entry.1)
  keys == queryKeys &&
    snapshot.queryResults.all (fun entry => isSortedStringsAllowEmpty entry.2) &&
    (match lookupQueryValues snapshot.queryResults "files" with
     | none => false
     | some values => values == derivedFiles snapshot.nodes) &&
    (match lookupQueryValues snapshot.queryResults "overlays" with
     | none => false
     | some values => values == derivedOverlays snapshot.nodes) &&
    (match lookupQueryValues snapshot.queryResults "typeFullNames" with
     | none => false
     | some values => values == derivedTypeFullNames snapshot.nodes)

def isObjectJ : JValue → Bool
  | JValue.object _ => true
  | _ => false

def isArrayJ : JValue → Bool
  | JValue.array _ => true
  | _ => false

def snapshotWellFormedBool (graphSchema : GraphSchema) (snapshot : Snapshot) : Bool :=
  snapshot.version == 3 &&
    snapshot.id != "" &&
    snapshot.frontend != "" &&
    snapshot.language != "" &&
    isObjectJ snapshot.observables &&
    isArrayJ snapshot.dataflowFlows &&
    isArrayJ snapshot.errorInputs &&
    nodesValid graphSchema snapshot.nodes &&
    edgesValid graphSchema snapshot.nodes snapshot.edges &&
    countMapValid snapshot.nodeCounts (countsOfLabels (snapshot.nodes.map (fun node => node.label))) &&
    countMapValid snapshot.edgeCounts (countsOfLabels (snapshot.edges.map (fun edge => edge.label))) &&
    queryResultsValid snapshot

abbrev SnapshotWellFormed (graphSchema : GraphSchema) (snapshot : Snapshot) : Prop :=
  snapshotWellFormedBool graphSchema snapshot = true

def checkSnapshot (graphSchema : GraphSchema) (snapshot : Snapshot) : Bool :=
  decide (SnapshotWellFormed graphSchema snapshot)

namespace Snapshot

theorem checkSnapshot_iff (graphSchema : GraphSchema) (snapshot : Snapshot) :
    checkSnapshot graphSchema snapshot = true ↔ SnapshotWellFormed graphSchema snapshot := by
  simp [checkSnapshot]

end Snapshot

end JoernGuardrails
