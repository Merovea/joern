import JoernGuardrails.Basic
import JoernGuardrails.Schema
import JoernGuardrails.Snapshot
import JoernGuardrails.Serialization

set_option maxRecDepth 4000

namespace JoernGuardrails

def exampleHexKey : String := String.ofList (List.replicate 64 'a')

def exampleOtherHexKey : String := String.ofList (List.replicate 63 'a' ++ ['b'])

def exampleSchema : GraphSchema :=
  {
    version := 3,
    cpgVersion := "1.7.79",
    nodeTypes := ["FILE", "META_DATA", "METHOD"],
    edgeTypes := ["AST"],
    properties := ["NAME", "OVERLAYS", "TYPE_FULL_NAME"],
    languages := ["C"],
    operators := ["<operator>.addition"],
    nodeProperties := [
      ("FILE", ["NAME"]),
      ("META_DATA", ["OVERLAYS"]),
      ("METHOD", ["TYPE_FULL_NAME"])
    ],
    propertyTypes := [
      { name := "NAME", formalType := "StringType", formalQuantity := "QtyOne" },
      { name := "OVERLAYS", formalType := "StringType", formalQuantity := "QtyMulti" },
      { name := "TYPE_FULL_NAME", formalType := "StringType", formalQuantity := "QtyOption" }
    ],
    propertyDefaults := [],
    edgeProperties := [("AST", none)],
    edgeEndpoints := {
      endpointKeys := ["edges", "source"],
      source := "GraphSchema neighboraccessors",
      edges := [
        ("AST", {
          entryKeys := ["pairs", "sources", "targets"],
          pairs := [
            {
              source := "FILE",
              target := "FILE",
              cardinalityIn := "many",
              cardinalityOut := "many"
            }
          ],
          sources := ["FILE"],
          targets := ["FILE"]
        })
      ]
    }
  }

def exampleNode : NodeRecord :=
  {
    key := exampleHexKey,
    label := "FILE",
    properties := [("NAME", JValue.string "a.c")]
  }

def exampleEdge : EdgeRecord :=
  {
    dst := exampleHexKey,
    label := "AST",
    property := none,
    src := exampleHexKey
  }

def exampleQueryResults : List (String × List String) :=
  [
    ("calls", ["<operator>.addition", "<operator>.addition"]),
    ("files", ["a.c"]),
    ("identifiers", []),
    ("literals", []),
    ("locals", []),
    ("methods", []),
    ("overlays", []),
    ("parameters", []),
    ("typeDecls", []),
    ("typeFullNames", [])
  ]

def exampleSnapshot : Snapshot :=
  {
    version := 3,
    id := "sample",
    frontend := "sample",
    language := "C",
    nodes := [exampleNode],
    edges := [exampleEdge],
    nodeCounts := [("FILE", 1)],
    edgeCounts := [("AST", 1)],
    queryResults := exampleQueryResults,
    observables := JValue.object [],
    dataflowFlows := JValue.array [],
    errorInputs := JValue.array []
  }

def exampleGraphNode : GraphNode :=
  {
    key := exampleHexKey,
    label := "FILE",
    properties := [("NAME", JValue.string "a.c")]
  }

def exampleGraphEdge : GraphEdge :=
  {
    dst := exampleHexKey,
    label := "AST",
    property := none,
    src := exampleHexKey
  }

def exampleGraph : GraphRecord :=
  {
    nodes := [exampleGraphNode],
    edges := [exampleGraphEdge]
  }

def duplicateExampleGraph : GraphRecord :=
  {
    nodes := [exampleGraphNode, exampleGraphNode],
    edges := [exampleGraphEdge]
  }

def conflictingDuplicateExampleGraph : GraphRecord :=
  {
    nodes := [
      exampleGraphNode,
      { exampleGraphNode with properties := [("NAME", JValue.string "b.c")] }
    ],
    edges := [
      {
        dst := exampleHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      }
    ]
  }

def nestedUnsortedGraph : GraphRecord :=
  {
    nodes := [
      {
        key := exampleHexKey,
        label := "FILE",
        properties := [("NAME", JValue.object [("b", JValue.int 2), ("a", JValue.int 1)])]
      }
    ],
    edges := [exampleGraphEdge]
  }

def unsortedPropertyKeysGraph : GraphRecord :=
  {
    nodes := [
      {
        key := exampleHexKey,
        label := "FILE",
        properties := [("TYPE_FULL_NAME", JValue.string "x"), ("NAME", JValue.string "a.c")]
      }
    ],
    edges := [exampleGraphEdge]
  }

def unsortedNodesGraph : GraphRecord :=
  {
    nodes := [
      {
        key := exampleHexKey,
        label := "FILE",
        properties := [("NAME", JValue.string "b.c")]
      },
      {
        key := exampleOtherHexKey,
        label := "FILE",
        properties := [("NAME", JValue.string "a.c")]
      }
    ],
    edges := [
      {
        dst := exampleOtherHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      }
    ]
  }

def unsortedEdgesGraph : GraphRecord :=
  {
    nodes := [
      exampleGraphNode,
      {
        key := exampleOtherHexKey,
        label := "FILE",
        properties := [("NAME", JValue.string "b.c")]
      }
    ],
    edges := [
      {
        dst := exampleOtherHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      },
      {
        dst := exampleHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      }
    ]
  }

def disallowedEndpointPairGraph : GraphRecord :=
  {
    nodes := [
      exampleGraphNode,
      {
        key := exampleOtherHexKey,
        label := "METHOD",
        properties := []
      }
    ],
    edges := [
      {
        dst := exampleOtherHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      }
    ]
  }

def missingEndpointGraph : GraphRecord :=
  {
    nodes := [exampleGraphNode],
    edges := [
      {
        dst := exampleOtherHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      }
    ]
  }

def badEdgePropertyGraph : GraphRecord :=
  {
    nodes := [exampleGraphNode],
    edges := [
      {
        dst := exampleHexKey,
        label := "AST",
        property := some (JValue.string "unexpected"),
        src := exampleHexKey
      }
    ]
  }

def normalizationAll : Normalization :=
  {
    collapseWhitespace := true,
    dropOverlays := true,
    dropEmptyStrings := true
  }

def normalizationEmptyStrings : Normalization :=
  {
    collapseWhitespace := false,
    dropOverlays := false,
    dropEmptyStrings := true
  }

def normalizationIdentity : Normalization :=
  {
    collapseWhitespace := false,
    dropOverlays := false,
    dropEmptyStrings := false
  }

def normalizationNode : GraphNode :=
  {
    key := exampleHexKey,
    label := "META_DATA",
    properties := [
      ("OVERLAYS", JValue.array [JValue.string "base"]),
      ("VERSION", JValue.string "  a\t\nb  ")
    ]
  }

def emptyStringNode : GraphNode :=
  {
    key := exampleOtherHexKey,
    label := "FILE",
    properties := [("NAME", JValue.string "")]
  }

def normalizationGraph : GraphRecord :=
  {
    nodes := [normalizationNode, emptyStringNode],
    edges := [
      {
        dst := exampleOtherHexKey,
        label := "AST",
        property := some (JValue.string "  x\t y "),
        src := exampleHexKey
      }
    ]
  }

def exampleSecondsGraph : GraphRecord :=
  {
    nodes := [exampleGraphNode, { exampleGraphNode with key := exampleOtherHexKey }],
    edges := [
      {
        dst := exampleOtherHexKey,
        label := "AST",
        property := none,
        src := exampleHexKey
      }
    ]
  }

def exampleSarif : JValue :=
  JValue.object [
    ("resultCount", JValue.int 1),
    ("ruleCount", JValue.int 1),
    ("runCount", JValue.int 1),
    ("schema", JValue.string "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json"),
    ("version", JValue.string "2.1.0")
  ]

def exampleContract : SerializationContract :=
  {
    version := 1,
    fixtureId := "serialization-oracle",
    sourceFixture := "cli/fixtures/flow/flow.c",
    graph := {
      nodes := [exampleGraphNode],
      edges := [exampleGraphEdge],
      nodeCounts := [("FILE", 1)],
      edgeCounts := [("AST", 1)]
    },
    graphDigest := exampleHexKey,
    nodeCount := 1,
    edgeCount := 1,
    nodeLabelCounts := [("FILE", 1)],
    edgeLabelCounts := [("AST", 1)],
    roundTrips := expectedRoundTrips,
    observations := [
      ("binaryRoundTrip", JValue.bool true),
      ("dotDumpFiles", JValue.array []),
      ("dotFlatgraphFiles", JValue.array [JValue.string "export.dot"]),
      ("graphmlFiles", JValue.array [JValue.string "export.xml"]),
      ("graphsonFiles", JValue.array [JValue.string "export.json"]),
      ("neo4jcsvFiles", JValue.array [JValue.string "edges_ast_data.csv", JValue.string "edges_ast_header.csv"]),
      ("sarif", exampleSarif),
      ("sliceDataflowKeys", JValue.array [JValue.string "$type", JValue.string "edges", JValue.string "nodes"]),
      ("sliceUsageKeys", JValue.array [JValue.string "$type", JValue.string "objectSlices", JValue.string "userDefinedTypes"]),
      ("vectorsKeys", JValue.array [JValue.string "edges", JValue.string "objects", JValue.string "vectors"])
    ]
  }

def exampleRuntimeFormat (observed : GraphRecord) : RuntimeFormat :=
  {
    id := "cpg-binary",
    collapseWhitespace := false,
    dropOverlays := false,
    dropEmptyStrings := false,
    observedGraph := observed
  }

def exampleRuntimeObservation (observed : GraphRecord) : RuntimeObservation :=
  {
    version := 1,
    fixturePath := "guardrails/contracts/cli/fixtures/flow/flow.c",
    fixtureSha256 := exampleHexKey,
    sourceGraph := exampleGraph,
    formats := [
      exampleRuntimeFormat observed,
      {
        id := "graphml",
        collapseWhitespace := true,
        dropOverlays := true,
        dropEmptyStrings := false,
        observedGraph := observed
      },
      {
        id := "graphson",
        collapseWhitespace := false,
        dropOverlays := false,
        dropEmptyStrings := false,
        observedGraph := observed
      },
      {
        id := "neo4jcsv",
        collapseWhitespace := false,
        dropOverlays := false,
        dropEmptyStrings := true,
        observedGraph := observed
      }
    ]
  }

example : checkSchema exampleSchema = true := by decide

example : schemaInvariantBool { exampleSchema with version := 2 } = false := by decide

example : schemaInvariantBool { exampleSchema with cpgVersion := "" } = false := by decide

example : schemaInvariantBool { exampleSchema with nodeTypes := ["META_DATA", "FILE", "METHOD"] } = false := by decide

example : schemaInvariantBool { exampleSchema with properties := ["OVERLAYS"] } = false := by decide

example : schemaInvariantBool { exampleSchema with edgeEndpoints := { exampleSchema.edgeEndpoints with source := "wrong" } } = false := by decide

example : schemaInvariantBool { exampleSchema with propertyTypes := [
    { name := "NAME", formalType := "BadType", formalQuantity := "QtyOne" },
    { name := "OVERLAYS", formalType := "StringType", formalQuantity := "QtyMulti" },
    { name := "TYPE_FULL_NAME", formalType := "StringType", formalQuantity := "QtyOption" }
  ] } = false := by decide

example : checkSnapshot exampleSchema exampleSnapshot = true := by decide

example : snapshotWellFormedBool exampleSchema {
    exampleSnapshot with
      nodes := [exampleNode, { exampleNode with properties := [("NAME", JValue.string "b.c")] }],
      nodeCounts := [("FILE", 2)],
      queryResults := [("calls", []), ("files", ["a.c", "b.c"]), ("identifiers", []), ("literals", []),
        ("locals", []), ("methods", []), ("overlays", []), ("parameters", []), ("typeDecls", []),
        ("typeFullNames", [])]
  } = false := by decide

example : snapshotWellFormedBool exampleSchema {
    exampleSnapshot with
      nodes := [exampleNode, exampleNode],
      nodeCounts := [("FILE", 2)]
  } = true := by decide

example : snapshotWellFormedBool exampleSchema {
    exampleSnapshot with
      nodes := [{ exampleNode with properties := [("NAME", JValue.string "b.c")] },
        { exampleNode with key := exampleOtherHexKey, properties := [("NAME", JValue.string "a.c")] }],
      nodeCounts := [("FILE", 2)],
      queryResults := [("calls", []), ("files", ["a.c", "b.c"]), ("identifiers", []), ("literals", []),
        ("locals", []), ("methods", []), ("overlays", []), ("parameters", []), ("typeDecls", []),
        ("typeFullNames", [])]
  } = false := by decide

example : snapshotWellFormedBool exampleSchema { exampleSnapshot with version := 2 } = false := by decide

example : snapshotWellFormedBool exampleSchema { exampleSnapshot with observables := JValue.array [] } = false := by decide

example : snapshotWellFormedBool exampleSchema { exampleSnapshot with nodeCounts := [("FILE", 2)] } = false := by decide

example : snapshotWellFormedBool exampleSchema { exampleSnapshot with edges := [{ exampleEdge with label := "BAD" }] } = false := by decide

example : snapshotWellFormedBool exampleSchema { exampleSnapshot with edges := [{ exampleEdge with property := some (JValue.string "x") }] } = false := by decide

example : snapshotWellFormedBool exampleSchema {
    exampleSnapshot with nodes := [{ exampleNode with properties := [("NAME", JValue.int 1)] }]
  } = false := by decide

example : graphWellFormedBool exampleSchema exampleGraph = true := by decide

example : graphRecordCanonicalBool exampleGraph = true := by decide

example : graphRecordCanonicalBool nestedUnsortedGraph = false := by decide

example : graphWellFormedBool exampleSchema nestedUnsortedGraph = true := by decide

example : graphRecordCanonicalBool (canonicalizeGraph nestedUnsortedGraph) = true := by decide

example : graphWellFormedBool exampleSchema unsortedPropertyKeysGraph = false := by decide

example : graphWellFormedBool exampleSchema unsortedNodesGraph = false := by decide

example : graphWellFormedBool exampleSchema unsortedEdgesGraph = false := by decide

example : graphWellFormedBool exampleSchema disallowedEndpointPairGraph = false := by decide

example : graphWellFormedBool
    { exampleSchema with edgeEndpoints := { exampleSchema.edgeEndpoints with source := "wrong source" } }
    disallowedEndpointPairGraph = false := by decide

example : graphWellFormedBool exampleSchema missingEndpointGraph = false := by decide

example : graphWellFormedBool exampleSchema badEdgePropertyGraph = false := by decide

example : countsOfLabels ["", "FILE", ""] = [("", 2), ("FILE", 1)] := by decide

example : graphEndpointClosedBool duplicateExampleGraph = true := by decide

example : graphWellFormedBool exampleSchema duplicateExampleGraph = true := by decide

example : graphEndpointClosedBool conflictingDuplicateExampleGraph = false := by decide

example : graphWellFormedBool exampleSchema conflictingDuplicateExampleGraph = false := by decide

example : (match decodeGraph (encodeGraph (canonicalizeGraph exampleGraph)) with
    | none => false
    | some decoded => graphRecordEqual decoded (canonicalizeGraph exampleGraph)) = true := by decide

example : jValueEqual (normalizeComparableValue true (JValue.string "  a\t\nb  ")) (JValue.string " a b ") = true := by decide

example : (normalizeNodeProperties normalizationAll normalizationNode).length == 1 := by decide

example : jEntriesEqual (normalizeNodeProperties normalizationAll normalizationNode) [("VERSION", JValue.string " a b ")] = true := by decide

example : jEntriesEqual (normalizeNodeProperties normalizationEmptyStrings emptyStringNode) [] = true := by decide

def optionJValueEqual (leftValue rightValue : Option JValue) : Bool :=
  match leftValue, rightValue with
  | none, none => true
  | some leftItem, some rightItem => jValueEqual leftItem rightItem
  | _, _ => false

example : optionJValueEqual (normalizeEdgeProperty true true (some (JValue.string ""))) (some (JValue.string "")) = true := by decide

example : normalizeEdgeProperty false true (some (JValue.string "")) = none := by decide

example : (match projectGraph normalizationIdentity duplicateExampleGraph with
    | some projectedGraph =>
        projectedGraph.nodeCount == 2 && projectedGraph.edgeCount == 1 &&
          projectedGraph.labelCounts.nodeCounts == [("FILE", 2)] &&
          projectedGraph.labelCounts.edgeCounts == [("AST", 1)]
    | none => false) = true := by decide

def conflictGraph : GraphRecord :=
  {
    nodes := [
      { exampleGraphNode with properties := [("NAME", JValue.string "b.c")] }
    ],
    edges := [exampleGraphEdge]
  }

example : runtimeFormatProjectionValid exampleGraph (exampleRuntimeFormat conflictGraph) = false := by decide

example : serializationContractWellFormedBool exampleSchema exampleContract = true := by decide

example : serializationContractWellFormedBool exampleSchema { exampleContract with version := 2 } = false := by decide

example : serializationContractWellFormedBool exampleSchema { exampleContract with roundTrips := expectedRoundTrips.drop 1 } = false := by decide

example : serializationContractWellFormedBool exampleSchema {
    exampleContract with
      observations := exampleContract.observations.map (fun entry =>
        if entry.1 == "dotDumpFiles" then ("dotDumpFiles", JValue.array [JValue.string "bad.dot"]) else entry)
  } = false := by decide

example : serializationContractWellFormedBool exampleSchema {
    exampleContract with graphDigest := "bad"
  } = false := by decide

example : runtimeObservationWellFormedBool (exampleRuntimeObservation exampleGraph) = true := by decide

example : runtimeObservationWellFormedBool (exampleRuntimeObservation conflictGraph) = false := by decide

example : runtimeCanonicalRoundtripBool (exampleRuntimeObservation exampleGraph) = true := by decide

end JoernGuardrails
