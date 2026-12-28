import JoernGuardrails.Basic

namespace JoernGuardrails

structure PropertyTypeEntry where
  name : String
  formalType : String
  formalQuantity : String
  deriving Repr, BEq

structure EdgePair where
  source : String
  target : String
  cardinalityIn : String
  cardinalityOut : String
  deriving Repr, BEq

structure EdgeEndpointEntry where
  entryKeys : List String
  pairs : List EdgePair
  sources : List String
  targets : List String
  deriving Repr, BEq

structure EdgeEndpoints where
  endpointKeys : List String
  source : String
  edges : List (String × EdgeEndpointEntry)
  deriving Repr, BEq

structure GraphSchema where
  version : Nat
  cpgVersion : String
  nodeTypes : List String
  edgeTypes : List String
  properties : List String
  languages : List String
  operators : List String
  nodeProperties : List (String × List String)
  propertyTypes : List PropertyTypeEntry
  propertyDefaults : List (String × JValue)
  edgeProperties : List (String × Option String)
  edgeEndpoints : EdgeEndpoints
  deriving Repr, BEq

def parseListMap {Element Item : Type} (parseItem : Element → Option Item) (items : List Element) : Option (List Item) :=
  match items with
  | [] => some []
  | head :: tail =>
      match parseItem head, parseListMap parseItem tail with
      | some parsedHead, some parsedTail => some (parsedHead :: parsedTail)
      | _, _ => none
termination_by items.length
decreasing_by simp_wf <;> omega

def parseExactEntries (value : JValue) (expected : List String) : Option (List (String × JValue)) :=
  match value with
  | JValue.object entries => if fieldKeysExact entries expected then some entries else none
  | _ => none

def parseStringField (entries : List (String × JValue)) (key : String) : Option String :=
  match lookupJ key entries with
  | none => none
  | some value => asStringValue value

def parseStringListField (entries : List (String × JValue)) (key : String) : Option (List String) :=
  match lookupJ key entries with
  | none => none
  | some value => asStringList value

def parseNatField (entries : List (String × JValue)) (key : String) : Option Nat :=
  match lookupJ key entries with
  | none => none
  | some value =>
      match asIntValue value with
      | none => none
      | some number => if number >= 0 then some number.toNat else none

def parseNodeProperties (value : JValue) : Option (List (String × List String)) :=
  match value with
  | JValue.object entries =>
      parseListMap (fun entry =>
        match asStringList entry.2 with
        | none => none
        | some names => some (entry.1, names)) entries
  | _ => none

def parsePropertyTypes (value : JValue) : Option (List PropertyTypeEntry) :=
  match value with
  | JValue.object entries =>
      parseListMap (fun entry =>
        match parseExactEntries entry.2 ["formalType", "formalQuantity"] with
        | none => none
        | some typeEntries =>
            match parseStringField typeEntries "formalType", parseStringField typeEntries "formalQuantity" with
            | some formalType, some formalQuantity =>
                some { name := entry.1, formalType := formalType, formalQuantity := formalQuantity }
            | _, _ => none) entries
  | _ => none

def parsePropertyDefaults (value : JValue) : Option (List (String × JValue)) :=
  match value with
  | JValue.object entries => some entries
  | _ => none

def parseEdgeProperties (value : JValue) : Option (List (String × Option String)) :=
  match value with
  | JValue.object entries =>
      parseListMap (fun entry =>
        match entry.2 with
        | JValue.null => some (entry.1, none)
        | JValue.string text => some (entry.1, some text)
        | _ => none) entries
  | _ => none

def parseEdgePair (value : JValue) : Option EdgePair :=
  match parseExactEntries value ["cardinalityIn", "cardinalityOut", "source", "target"] with
  | none => none
  | some entries =>
      match parseStringField entries "cardinalityIn", parseStringField entries "cardinalityOut",
        parseStringField entries "source", parseStringField entries "target" with
      | some cardinalityIn, some cardinalityOut, some source, some target =>
          some { source := source, target := target, cardinalityIn := cardinalityIn, cardinalityOut := cardinalityOut }
      | _, _, _, _ => none

def parseEndpointEntry (value : JValue) : Option EdgeEndpointEntry :=
  match value with
  | JValue.object entries =>
      match fieldKeysExact entries ["pairs", "sources", "targets"] with
      | false => none
      | true =>
          match lookupJ "pairs" entries, lookupJ "sources" entries, lookupJ "targets" entries with
          | some pairsValue, some sourcesValue, some targetsValue =>
              match asArrayValue pairsValue with
              | none => none
              | some pairValues =>
                  match parseListMap parseEdgePair pairValues, asStringList sourcesValue, asStringList targetsValue with
                  | some pairs, some sources, some targets =>
                      some {
                        entryKeys := listKeys entries,
                        pairs := pairs,
                        sources := sources,
                        targets := targets
                      }
                  | _, _, _ => none
          | _, _, _ => none
  | _ => none

def parseEdgeEndpoints (value : JValue) : Option EdgeEndpoints :=
  match value with
  | JValue.object entries =>
      match fieldKeysExact entries ["edges", "source"] with
      | false => none
      | true =>
          match parseStringField entries "source", lookupJ "edges" entries with
          | some source, some edgesValue =>
              match edgesValue with
              | JValue.object edgeEntries =>
                  match parseListMap (fun entry =>
                    match parseEndpointEntry entry.2 with
                    | none => none
                    | some parsed => some (entry.1, parsed)) edgeEntries with
                  | some parsedEdges =>
                      some {
                        endpointKeys := listKeys entries,
                        source := source,
                        edges := parsedEdges
                      }
                  | none => none
              | _ => none
          | _, _ => none
  | _ => none

def parseGraphSchema (value : JValue) : Option GraphSchema :=
  match parseExactEntries value [
    "version", "cpgVersion", "nodeTypes", "edgeTypes", "properties", "languages", "operators",
    "nodeProperties", "propertyTypes", "propertyDefaults", "edgeProperties", "edgeEndpoints"
  ] with
  | none => none
  | some entries =>
      match parseNatField entries "version", parseStringField entries "cpgVersion",
        parseStringListField entries "nodeTypes", parseStringListField entries "edgeTypes",
        parseStringListField entries "properties", parseStringListField entries "languages",
        parseStringListField entries "operators", lookupJ "nodeProperties" entries,
        lookupJ "propertyTypes" entries, lookupJ "propertyDefaults" entries,
        lookupJ "edgeProperties" entries, lookupJ "edgeEndpoints" entries with
      | some version, some cpgVersion, some nodeTypes, some edgeTypes, some properties,
        some languages, some operators, some nodePropertiesValue, some propertyTypesValue,
        some propertyDefaultsValue, some edgePropertiesValue, some edgeEndpointsValue =>
          match parseNodeProperties nodePropertiesValue, parsePropertyTypes propertyTypesValue,
            parsePropertyDefaults propertyDefaultsValue, parseEdgeProperties edgePropertiesValue,
            parseEdgeEndpoints edgeEndpointsValue with
          | some nodeProperties, some propertyTypes, some propertyDefaults, some edgeProperties,
            some edgeEndpoints =>
              some {
                version := version,
                cpgVersion := cpgVersion,
                nodeTypes := nodeTypes,
                edgeTypes := edgeTypes,
                properties := properties,
                languages := languages,
                operators := operators,
                nodeProperties := nodeProperties,
                propertyTypes := propertyTypes,
                propertyDefaults := propertyDefaults,
                edgeProperties := edgeProperties,
                edgeEndpoints := edgeEndpoints
              }
          | _, _, _, _, _ => none
      | _, _, _, _, _, _, _, _, _, _, _, _ => none

def formalTypeValid (text : String) : Bool :=
  ["Bool", "Byte", "Short", "Int", "Long", "Float", "Double", "String", "Ref", "Nothing"].any
    (fun base => text == base ++ "Type" || text == base ++ "TypeWithDefault")

def formalQuantityValid (text : String) : Bool :=
  text == "QtyNone" || text == "QtyOne" || text == "QtyOption" || text == "QtyMulti"

def cardinalityValid (text : String) : Bool :=
  text == "one" || text == "zeroOrOne" || text == "many"

def listContains (item : String) (items : List String) : Bool :=
  items.any (fun entry => entry == item)

def unionNodePropertyNames (nodeProperties : List (String × List String)) : List String :=
  sortUniqueNonEmpty (nodeProperties.flatMap (fun entry => entry.2))

def nodePropertyNamesSortedValid (nodeTypes : List String) (properties : List String)
    (nodeProperties : List (String × List String)) : Bool :=
  let keys := nodeProperties.map (fun entry => entry.1)
  isStrictSorted keys &&
    keys == nodeTypes &&
    nodeProperties.all (fun entry =>
      allNonEmpty entry.2 && isStrictSorted entry.2 && entry.2.all (fun name => listContains name properties))

def propertyTypesValid (propertyTypes : List PropertyTypeEntry) (unionNames : List String) : Bool :=
  let keys := propertyTypes.map (fun entry => entry.name)
  isStrictSorted keys &&
    keys == unionNames &&
    propertyTypes.all (fun entry => formalTypeValid entry.formalType && formalQuantityValid entry.formalQuantity)

def propertyDefaultsValid (propertyTypes : List PropertyTypeEntry) (defaults : List (String × JValue)) : Bool :=
  let typeNames := propertyTypes.map (fun entry => entry.name)
  let keys := defaults.map (fun entry => entry.1)
  isStrictSorted keys &&
    keys.all (fun name => listContains name typeNames) &&
    defaults.all (fun entry => isScalarJ entry.2)

def edgePropertiesValid (edgeTypes : List String) (edgeProperties : List (String × Option String)) : Bool :=
  let keys := edgeProperties.map (fun entry => entry.1)
  isStrictSorted keys &&
    keys == edgeTypes &&
    edgeProperties.all (fun entry =>
      match entry.2 with
      | none => true
      | some text => text != "")

def pairLessEqual (leftPair rightPair : EdgePair) : Bool :=
  if leftPair.source == rightPair.source then
    compareStrings leftPair.target rightPair.target != Ordering.gt
  else compareStrings leftPair.source rightPair.source == Ordering.lt

def pairsSortedUnique (pairs : List EdgePair) : Bool :=
  match pairs with
  | [] => true
  | first :: rest =>
      let rec check (previous : EdgePair) (remaining : List EdgePair) : Bool :=
        match remaining with
        | [] => true
        | current :: tail =>
            let differentPair := previous.source != current.source || previous.target != current.target
            if differentPair && pairLessEqual previous current then check current tail else false
      check first rest

def uniqueSorted (items : List String) : List String :=
  sortUniqueNonEmpty items

def endpointEntryValid (nodeTypes : List String) (entry : EdgeEndpointEntry) : Bool :=
  let keysExact := entry.entryKeys == ["pairs", "sources", "targets"]
  let pairsNonEmpty := !entry.pairs.isEmpty
  let pairsValid := entry.pairs.all (fun pair =>
    cardinalityValid pair.cardinalityIn && cardinalityValid pair.cardinalityOut &&
      listContains pair.source nodeTypes && listContains pair.target nodeTypes)
  let expectedSources := uniqueSorted (entry.pairs.map (fun pair => pair.source))
  let expectedTargets := uniqueSorted (entry.pairs.map (fun pair => pair.target))
  keysExact && pairsNonEmpty && pairsValid && pairsSortedUnique entry.pairs &&
    entry.sources == expectedSources && entry.targets == expectedTargets

def edgeEndpointsValid (nodeTypes : List String) (edgeTypes : List String) (edgeEndpoints : EdgeEndpoints) : Bool :=
  let edgeKeys := edgeEndpoints.edges.map (fun entry => entry.1)
  edgeEndpoints.endpointKeys == ["edges", "source"] &&
    edgeEndpoints.source == "GraphSchema neighboraccessors" &&
    isStrictSorted edgeKeys &&
    edgeKeys == edgeTypes &&
    edgeEndpoints.edges.all (fun entry => endpointEntryValid nodeTypes entry.2)

def schemaInvariantBool (graphSchema : GraphSchema) : Bool :=
  graphSchema.version == 3 &&
    graphSchema.cpgVersion != "" &&
    isSortedNonEmptyUnique graphSchema.nodeTypes &&
    isSortedNonEmptyUnique graphSchema.edgeTypes &&
    isSortedNonEmptyUnique graphSchema.properties &&
    isSortedNonEmptyUnique graphSchema.languages &&
    isSortedNonEmptyUnique graphSchema.operators &&
    let unionNames := unionNodePropertyNames graphSchema.nodeProperties
    nodePropertyNamesSortedValid graphSchema.nodeTypes graphSchema.properties graphSchema.nodeProperties &&
    propertyTypesValid graphSchema.propertyTypes unionNames &&
    propertyDefaultsValid graphSchema.propertyTypes graphSchema.propertyDefaults &&
    edgePropertiesValid graphSchema.edgeTypes graphSchema.edgeProperties &&
    edgeEndpointsValid graphSchema.nodeTypes graphSchema.edgeTypes graphSchema.edgeEndpoints

abbrev SchemaInvariant (graphSchema : GraphSchema) : Prop :=
  schemaInvariantBool graphSchema = true

def checkSchema (graphSchema : GraphSchema) : Bool :=
  decide (SchemaInvariant graphSchema)

namespace Schema

theorem checkSchema_iff (graphSchema : GraphSchema) :
    checkSchema graphSchema = true ↔ SchemaInvariant graphSchema := by
  simp [checkSchema]

end Schema

end JoernGuardrails
