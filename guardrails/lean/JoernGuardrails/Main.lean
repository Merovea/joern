import JoernGuardrails.Basic
import JoernGuardrails.Schema
import JoernGuardrails.Snapshot
import JoernGuardrails.Serialization

namespace JoernGuardrails

mutual
  def renderCompact (value : JValue) : String :=
    match value with
    | JValue.null => "null"
    | JValue.bool flag => if flag then "true" else "false"
    | JValue.int number => toString number
    | JValue.string text => quoteJsonString text
    | JValue.array items => "[" ++ String.intercalate "," (renderCompactItems items) ++ "]"
    | JValue.object entries => "{" ++ String.intercalate "," (renderCompactEntries entries) ++ "}"

  def renderCompactItems (items : List JValue) : List String :=
    match items with
    | [] => []
    | head :: tail => renderCompact head :: renderCompactItems tail

  def renderCompactEntries (entries : List (String × JValue)) : List String :=
    match entries with
    | [] => []
    | head :: tail => (quoteJsonString head.1 ++ ":" ++ renderCompact head.2) :: renderCompactEntries tail
end

def stringArray (items : List String) : JValue := JValue.array (items.map JValue.string)

def sortUniqueStrings (items : List String) : List String := sortUniqueNonEmpty items

def invariantOrder : List String := ["graph-schema", "behavior-snapshot", "serialization-graph"]

def theoremList (invariantId : String) : List String :=
  match invariantId with
  | "graph-schema" => ["JoernGuardrails.Schema.checkSchema_iff"]
  | "behavior-snapshot" => ["JoernGuardrails.Snapshot.checkSnapshot_iff"]
  | "serialization-graph" => [
      "JoernGuardrails.Serialization.canonical_roundtrip_preserves_graph",
      "JoernGuardrails.Serialization.projection_preserves_endpoints"
    ]
  | _ => []

def producerList : List String := ["scala-oracle", "rust-provider"]

def runtimeProducerList (invariantId : String) : List String :=
  if invariantId == "serialization-graph" then ["scala-oracle"] else []

structure CheckManifest where
  implementation : String
  invariant : String
  subject : String
  mode : String
  data : JValue
  deriving Repr

structure ObservationRow where
  implementation : String
  invariant : String
  subject : String
  mode : String
  passed : Bool
  codes : List String
  deriving Repr

def parseManifestEntry (value : JValue) : Option CheckManifest :=
  match value with
  | JValue.object entries =>
      if !fieldKeysExact entries ["implementation", "invariant", "subject", "mode", "data"] then none
      else
        match parseStringField entries "implementation", parseStringField entries "invariant",
          parseStringField entries "subject", parseStringField entries "mode", lookupJ "data" entries with
        | some implementation, some invariant, some subject, some mode, some data =>
            if implementation != "scala-oracle" && implementation != "rust-provider" then none
            else if mode != "contract" && mode != "runtime" then none
            else if invariant != "graph-schema" && invariant != "behavior-snapshot" && invariant != "serialization-graph" then none
            else some {
              implementation := implementation,
              invariant := invariant,
              subject := subject,
              mode := mode,
              data := data
            }
        | _, _, _, _, _ => none
  | _ => none

structure CheckInput where
  manifests : List CheckManifest
  deriving Repr

def parseCheckInput (value : JValue) : Option CheckInput :=
  match value with
  | JValue.object entries =>
      if !fieldKeysExact entries ["version", "manifests"] then none
      else
        match parseNatField entries "version", lookupJ "manifests" entries with
        | some version, some manifestsValue =>
            if version != 1 then none
            else
              match asArrayValue manifestsValue with
              | none => none
              | some manifestValues =>
                  match parseListMap parseManifestEntry manifestValues with
                  | none => none
                  | some manifests => some { manifests := manifests }
        | _, _ => none
  | _ => none

def findSchemaForImplementation (manifests : List CheckManifest) (implementation : String) :
    Option GraphSchema :=
  match manifests.find? (fun manifest =>
    manifest.implementation == implementation && manifest.invariant == "graph-schema" && manifest.mode == "contract") with
  | none => none
  | some manifest =>
      match parseGraphSchema manifest.data with
      | none => none
      | some graphSchema => some graphSchema

def graphWellFormedRoundtripValid (graphSchema : GraphSchema) (graphRecord : GraphRecord) : Bool :=
  if !graphWellFormedBool graphSchema graphRecord then true
  else
    let canonical := canonicalizeGraph graphRecord
    decodeGraph (encodeGraph canonical) == some canonical

def serializeContractGraphRecord (contract : SerializationContract) : GraphRecord :=
  { nodes := contract.graph.nodes, edges := contract.graph.edges }

def serializationContractCodes (graphSchema : GraphSchema) (data : JValue) : List String :=
  match parseSerializationContract data with
  | none => ["serialization-contract-invariant"]
  | some contract =>
      if !serializationContractWellFormedBool graphSchema contract then ["serialization-contract-invariant"]
      else
        let graphRecord := serializeContractGraphRecord contract
        if graphWellFormedBool graphSchema graphRecord then
          if graphWellFormedRoundtripValid graphSchema graphRecord then [] else ["canonical-roundtrip"]
        else ["serialization-contract-invariant"]

def runtimeCodes (data : JValue) : List String :=
  match parseRuntimeObservation data with
  | none => ["serialization-runtime-invariant"]
  | some observation =>
      if !runtimeObservationStructureValid observation then ["serialization-runtime-invariant"]
      else if !runtimeObservationProjectionValid observation then ["graph-projection-mismatch"]
      else if !runtimeCanonicalRoundtripBool observation then ["canonical-roundtrip"]
      else []

def schemaCodes (data : JValue) : List String :=
  match parseGraphSchema data with
  | none => ["schema-invariant"]
  | some graphSchema => if checkSchema graphSchema then [] else ["schema-invariant"]

def snapshotCodes (schemaOption : Option GraphSchema) (data : JValue) : List String :=
  match schemaOption with
  | none => ["missing-schema"]
  | some graphSchema =>
      match parseSnapshot data with
      | none => ["snapshot-invariant"]
      | some snapshot => if checkSnapshot graphSchema snapshot then [] else ["snapshot-invariant"]

def manifestCodes (manifests : List CheckManifest) (manifest : CheckManifest) : List String :=
  match manifest.invariant with
  | "graph-schema" =>
      if manifest.mode == "contract" then schemaCodes manifest.data else ["invalid-data"]
  | "behavior-snapshot" =>
      if manifest.mode == "contract" then
        snapshotCodes (findSchemaForImplementation manifests manifest.implementation) manifest.data
      else ["invalid-data"]
  | "serialization-graph" =>
      if manifest.mode == "contract" then
        match findSchemaForImplementation manifests manifest.implementation with
        | none => ["missing-schema"]
        | some graphSchema => serializationContractCodes graphSchema manifest.data
      else if manifest.mode == "runtime" then runtimeCodes manifest.data
      else ["invalid-data"]
  | _ => ["invalid-data"]

def observationRowKey (row : ObservationRow) : String :=
  row.implementation ++ "\u0000" ++ row.invariant ++ "\u0000" ++ row.subject ++ "\u0000" ++ row.mode

def insertObservationRow (row : ObservationRow) (remaining : List ObservationRow) : List ObservationRow :=
  match remaining with
  | [] => [row]
  | head :: tail =>
      if observationRowKey row < observationRowKey head then row :: head :: tail
      else head :: insertObservationRow row tail

def sortObservationRows (rows : List ObservationRow) : List ObservationRow :=
  match rows with
  | [] => []
  | head :: tail => insertObservationRow head (sortObservationRows tail)

def renderCheckReport (manifests : List CheckManifest) : JValue × Bool :=
  let rows := manifests.map (fun manifest =>
    let codes := sortUniqueStrings (manifestCodes manifests manifest)
    { implementation := manifest.implementation,
      invariant := manifest.invariant,
      subject := manifest.subject,
      mode := manifest.mode,
      passed := codes.isEmpty,
      codes := codes })
  let sortedRows := sortObservationRows rows
  let invariantRows := invariantOrder.map (fun invariantId =>
    let matching := sortedRows.filter (fun row => row.invariant == invariantId)
    let passed := !matching.isEmpty && matching.all (fun row => row.passed)
    (invariantId, passed, matching))
  let missingInvariants := invariantRows.filter (fun entry => entry.2.2.isEmpty) |>.map (fun entry => entry.1)
  let observationJson := sortedRows.map (fun row =>
    JValue.object [
      ("implementation", JValue.string row.implementation),
      ("invariant", JValue.string row.invariant),
      ("subject", JValue.string row.subject),
      ("mode", JValue.string row.mode),
      ("status", JValue.string (if row.passed then "passed" else "failed")),
      ("violations", stringArray row.codes)
    ])
  let invariantJson := invariantRows.map (fun entry =>
    let (invariantId, passed, _) := entry
    JValue.object [
      ("id", JValue.string invariantId),
      ("theorems", stringArray (theoremList invariantId)),
      ("producers", stringArray producerList),
      ("runtimeProducers", stringArray (runtimeProducerList invariantId)),
      ("status", JValue.string (if passed then "passed" else "failed"))
    ])
  let allCodes := (sortedRows.flatMap (fun row => row.codes)) ++
    (if missingInvariants.isEmpty then [] else ["missing-schema"])
  let uniqueViolations := sortUniqueStrings allCodes
  let overallPassed := invariantRows.all (fun entry => entry.2.1) && sortedRows.all (fun row => row.passed) &&
    missingInvariants.isEmpty
  let report := JValue.object [
    ("version", JValue.int 1),
    ("lane", JValue.string "lean"),
    ("status", JValue.string (if overallPassed then "passed" else "failed")),
    ("invariants", JValue.array invariantJson),
    ("observations", JValue.array observationJson),
    ("violations", stringArray uniqueViolations)
  ]
  (report, overallPassed)

def findConformanceSchema (cases : List (String × JValue)) : Option GraphSchema :=
  let schemas := cases.filterMap (fun entry =>
    match entry.2 with
    | JValue.object objectEntries =>
        match parseStringField objectEntries "kind", lookupJ "data" objectEntries with
        | some kindName, some data =>
            if kindName == "schema" then
              match parseGraphSchema data with
              | some graphSchema => if checkSchema graphSchema then some graphSchema else none
              | none => none
            else none
        | _, _ => none
    | _ => none)
  match schemas with
  | first :: _ => some first
  | [] => none

def caseFieldString (entries : List (String × JValue)) (key : String) : Option String :=
  match lookupJ key entries with
  | some (JValue.string text) => some text
  | _ => none

def caseEvaluation (schemaOption : Option GraphSchema) (kindText : String) (data : JValue) :
    String × Option String :=
  match kindText with
  | "schema" =>
      let codes := schemaCodes data
      if codes.isEmpty then ("accept", none) else ("reject", some "schema-invariant")
  | "snapshot" =>
      let codes := snapshotCodes schemaOption data
      if codes.isEmpty then ("accept", none)
      else
        match codes with
        | "missing-schema" :: _ => ("reject", some "missing-schema")
        | _ => ("reject", some "snapshot-invariant")
  | "serialization-contract" =>
      match schemaOption with
      | none => ("reject", some "missing-schema")
      | some graphSchema =>
          let codes := serializationContractCodes graphSchema data
          if codes.isEmpty then ("accept", none)
          else
            match codes with
            | "canonical-roundtrip" :: _ => ("reject", some "canonical-roundtrip")
            | _ => ("reject", some "serialization-contract-invariant")
  | "serialization-runtime" =>
      let codes := runtimeCodes data
      if codes.isEmpty then ("accept", none)
      else
        match codes with
        | "graph-projection-mismatch" :: _ => ("reject", some "graph-projection-mismatch")
        | "canonical-roundtrip" :: _ => ("reject", some "canonical-roundtrip")
        | _ => ("reject", some "serialization-runtime-invariant")
  | _ => ("reject", some "invalid-data")

def evaluateConformanceCase (schemaOption : Option GraphSchema) (idValue : String) (caseValue : JValue) :
    JValue × Bool :=
  match caseValue with
  | JValue.object entries =>
      let family := match caseFieldString entries "family" with | some text => text | none => ""
      let agreement := match caseFieldString entries "agreement" with | some text => text | none => ""
      let kindText := match caseFieldString entries "kind" with | some text => text | none => ""
      let expected := match caseFieldString entries "expected" with | some text => text | none => ""
      let expectedCode := match lookupJ "expectedCode" entries with
        | some (JValue.string text) => some text
        | _ => none
      match kindText with
      | "canonical-json" =>
          let inputText := match lookupJ "inputText" entries with
            | some (JValue.string text) => text
            | _ => ""
          match parseStrictJson inputText with
          | none =>
              let status := "reject"
              let code := "canonical-json-invalid"
              let matched := expected == status && expectedCode == some code
              let row := JValue.object [
                ("id", JValue.string idValue),
                ("family", JValue.string family),
                ("agreement", JValue.string agreement),
                ("status", JValue.string status),
                ("code", JValue.string code)
              ]
              (row, matched)
          | some parsedValue =>
              let status := "accept"
              let canonicalText := canonicalJson parsedValue
              let matched := expected == status && expectedCode == none
              let row := JValue.object [
                ("id", JValue.string idValue),
                ("family", JValue.string family),
                ("agreement", JValue.string agreement),
                ("status", JValue.string status),
                ("code", JValue.string ""),
                ("canonical", JValue.string canonicalText)
              ]
              (row, matched)
      | _ =>
          let data := match lookupJ "data" entries with | some value => value | none => JValue.null
          let (status, codeOption) := caseEvaluation schemaOption kindText data
          let codeText := match codeOption with | some text => text | none => ""
          let matched := expected == status &&
            (match status with
             | "accept" => expectedCode == none
             | "reject" => match codeOption with
                 | none => false
                 | some code => expectedCode == some code
             | _ => false)
          let row := JValue.object [
            ("id", JValue.string idValue),
            ("family", JValue.string family),
            ("agreement", JValue.string agreement),
            ("status", JValue.string status),
            ("code", JValue.string codeText)
          ]
          (row, matched)
  | _ =>
      (JValue.object [
        ("id", JValue.string idValue),
        ("family", JValue.string ""),
        ("agreement", JValue.string ""),
        ("status", JValue.string "reject"),
        ("code", JValue.string "invalid-data")
      ], false)

def processConformance (value : JValue) : Option (JValue × Bool) :=
  match value with
  | JValue.object entries =>
      if !fieldKeysExact entries ["version", "cases"] then none
      else
        match parseNatField entries "version", lookupJ "cases" entries with
        | some version, some casesValue =>
            if version != 1 then none
            else
              match asArrayValue casesValue with
              | none => none
              | some caseValues =>
                  let parsedCases := caseValues.filterMap (fun caseValue =>
                    match caseValue with
                    | JValue.object caseEntries =>
                        match caseFieldString caseEntries "id" with
                        | some idValue => some (idValue, caseValue)
                        | none => none
                    | _ => none)
                  if parsedCases.length != caseValues.length then none
                  else
                    let schemaOption := findConformanceSchema parsedCases
                    let evaluated := parsedCases.map (fun entry =>
                      evaluateConformanceCase schemaOption entry.1 entry.2)
                    let rows := evaluated.map (fun entry => entry.1)
                    let allMatched := evaluated.all (fun entry => entry.2)
                    let violations :=
                      if allMatched then [] else ["conformance case mismatch"]
                    let report := JValue.object [
                      ("version", JValue.int 1),
                      ("status", JValue.string (if allMatched then "passed" else "failed")),
                      ("cases", JValue.array rows),
                      ("violations", stringArray violations)
                    ]
                    some (report, allMatched)
        | _, _ => none
  | _ => none

def readInputFile (path : String) : IO (Option String) := do
  try
    let text ← IO.FS.readFile path
    pure (some text)
  catch _ =>
    pure none

def runCheck (path : String) : IO UInt32 := do
  let textOption ← readInputFile path
  match textOption with
  | none =>
      IO.eprintln "input read failed"
      pure 2
  | some text =>
      match parseStrictJson text with
      | none =>
          IO.eprintln "input parse failed"
          pure 2
      | some value =>
          match parseCheckInput value with
          | none =>
              IO.eprintln "input schema invalid"
              pure 2
          | some input =>
              let (report, passed) := renderCheckReport input.manifests
              IO.println (renderCompact report)
              pure (if passed then 0 else 1)

def runConformance (path : String) : IO UInt32 := do
  let textOption ← readInputFile path
  match textOption with
  | none =>
      IO.eprintln "input read failed"
      pure 2
  | some text =>
      match parseStrictJson text with
      | none =>
          IO.eprintln "input parse failed"
          pure 2
      | some value =>
          match processConformance value with
          | none =>
              IO.eprintln "input schema invalid"
              pure 2
          | some (report, passed) =>
              IO.println (renderCompact report)
              pure (if passed then 0 else 1)

def runCanonicalize (path : String) : IO UInt32 := do
  let textOption ← readInputFile path
  match textOption with
  | none =>
      IO.eprintln "input read failed"
      pure 2
  | some text =>
      match parseStrictJson text with
      | none =>
          IO.eprintln "canonical-json-invalid"
          pure 1
      | some value =>
          IO.print (canonicalJson value)
          pure 0

def parseModeAndInput (args : List String) : Option (String × String) :=
  match args with
  | [mode, "--input", path] => some (mode, path)
  | _ => none

def runMain (args : List String) : IO UInt32 := do
  match parseModeAndInput args with
  | none =>
      IO.eprintln "usage: joern-guardrails-lean <check|conformance|canonicalize> --input <path>"
      pure 2
  | some (mode, path) =>
      match mode with
      | "check" => runCheck path
      | "conformance" => runConformance path
      | "canonicalize" => runCanonicalize path
      | _ =>
          IO.eprintln "usage: joern-guardrails-lean <check|conformance|canonicalize> --input <path>"
          pure 2

end JoernGuardrails

def main (args : List String) : IO UInt32 :=
  JoernGuardrails.runMain args
