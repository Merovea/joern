namespace JoernGuardrails

inductive JValue where
  | null
  | bool (value : Bool)
  | int (value : Int)
  | string (value : String)
  | array (items : List JValue)
  | object (entries : List (String × JValue))
  deriving Repr, BEq

inductive CJson where
  | null
  | bool (value : Bool)
  | int (value : Int)
  | string (value : String)
  | array (items : List CJson)
  | object (entries : List (String × CJson))
  deriving Repr, BEq

def compareStrings (leftValue rightValue : String) : Ordering :=
  if leftValue < rightValue then Ordering.lt
  else if leftValue > rightValue then Ordering.gt
  else Ordering.eq

mutual
  def jValueEqual : JValue → JValue → Bool
    | JValue.null, JValue.null => true
    | JValue.bool leftValue, JValue.bool rightValue => leftValue == rightValue
    | JValue.int leftValue, JValue.int rightValue => leftValue == rightValue
    | JValue.string leftValue, JValue.string rightValue => leftValue == rightValue
    | JValue.array leftItems, JValue.array rightItems => jValuesEqual leftItems rightItems
    | JValue.object leftEntries, JValue.object rightEntries => jEntriesEqual leftEntries rightEntries
    | _, _ => false

  def jValuesEqual (leftItems rightItems : List JValue) : Bool :=
    match leftItems, rightItems with
    | [], [] => true
    | leftHead :: leftTail, rightHead :: rightTail =>
        jValueEqual leftHead rightHead && jValuesEqual leftTail rightTail
    | _, _ => false

  def jEntriesEqual (leftEntries rightEntries : List (String × JValue)) : Bool :=
    match leftEntries, rightEntries with
    | [], [] => true
    | leftHead :: leftTail, rightHead :: rightTail =>
        leftHead.1 == rightHead.1 && jValueEqual leftHead.2 rightHead.2 &&
          jEntriesEqual leftTail rightTail
    | _, _ => false
end

mutual
  def insertPair (entry : String × JValue) (entries : List (String × JValue)) : List (String × JValue) :=
    match entries with
    | [] => [entry]
    | head :: tail =>
        if entry.1 < head.1 then
          entry :: head :: tail
        else
          head :: insertPair entry tail

  def sortJEntries (entries : List (String × JValue)) : List (String × JValue) :=
    match entries with
    | [] => []
    | head :: tail => insertPair head (sortJEntries tail)
end

mutual
  def insertCJsonEntry (entry : String × CJson) (entries : List (String × CJson)) : List (String × CJson) :=
    match entries with
    | [] => [entry]
    | head :: tail =>
        if entry.1 < head.1 then entry :: head :: tail else head :: insertCJsonEntry entry tail

  def sortCJsonEntries (entries : List (String × CJson)) : List (String × CJson) :=
    match entries with
    | [] => []
    | head :: tail => insertCJsonEntry head (sortCJsonEntries tail)
end

mutual
  def toCanonicalValue (value : JValue) : CJson :=
    match value with
    | JValue.null => CJson.null
    | JValue.bool flag => CJson.bool flag
    | JValue.int number => CJson.int number
    | JValue.string text => CJson.string text
    | JValue.array items => CJson.array (toCanonicalItems items)
    | JValue.object entries => CJson.object (sortCJsonEntries (toCanonicalEntries entries))

  def toCanonicalItems (items : List JValue) : List CJson :=
    match items with
    | [] => []
    | head :: tail => toCanonicalValue head :: toCanonicalItems tail

  def toCanonicalEntries (entries : List (String × JValue)) : List (String × CJson) :=
    match entries with
    | [] => []
    | head :: tail => (head.1, toCanonicalValue head.2) :: toCanonicalEntries tail
end

def hexDigit (digit : Nat) : Char :=
  if digit < 10 then Char.ofNat (48 + digit) else Char.ofNat (87 + digit)

def hex4 (value : Nat) : String :=
  String.ofList [
    hexDigit ((value / 4096) % 16),
    hexDigit ((value / 256) % 16),
    hexDigit ((value / 16) % 16),
    hexDigit (value % 16)
  ]

def escapeJsonChar (character : Char) : String :=
  let code := character.toNat
  if character == '"' then "\\\""
  else if character == '\\' then "\\\\"
  else if code < 0x20 || code >= 0x7f then
    if code <= 0xffff then "\\u" ++ hex4 code
    else
      let adjusted := code - 0x10000
      let high := 0xd800 + adjusted / 0x400
      let low := 0xdc00 + adjusted % 0x400
      "\\u" ++ hex4 high ++ "\\u" ++ hex4 low
  else String.singleton character

def quoteJsonString (value : String) : String :=
  "\"" ++ String.join (value.toList.map escapeJsonChar) ++ "\""

mutual
  def canonicalValueText (value : CJson) : String :=
    match value with
    | CJson.null => "null"
    | CJson.bool flag => if flag then "true" else "false"
    | CJson.int number => toString number
    | CJson.string text => quoteJsonString text
    | CJson.array items => "[" ++ String.intercalate "," (canonicalItemsText items) ++ "]"
    | CJson.object entries => "{" ++ String.intercalate "," (canonicalEntriesText entries) ++ "}"

  def canonicalItemsText (items : List CJson) : List String :=
    match items with
    | [] => []
    | head :: tail => canonicalValueText head :: canonicalItemsText tail

  def canonicalEntriesText (entries : List (String × CJson)) : List String :=
    match entries with
    | [] => []
    | head :: tail => (quoteJsonString head.1 ++ ":" ++ canonicalValueText head.2) :: canonicalEntriesText tail
end

def canonicalJson (value : JValue) : String :=
  canonicalValueText (toCanonicalValue value)

def listKeys (entries : List (String × JValue)) : List String :=
  entries.map (fun entry => entry.1)

def lookupJ (key : String) (entries : List (String × JValue)) : Option JValue :=
  match entries with
  | [] => none
  | entry :: rest =>
      if entry.1 == key then some entry.2 else lookupJ key rest

def lookupC (key : String) (entries : List (String × CJson)) : Option CJson :=
  match entries with
  | [] => none
  | entry :: rest =>
      if entry.1 == key then some entry.2 else lookupC key rest

def strictSortedFrom (previous : String) (remaining : List String) : Bool :=
  match remaining with
  | [] => true
  | current :: tail =>
      if previous < current then strictSortedFrom current tail else false

def isStrictSorted (items : List String) : Bool :=
  match items with
  | [] => true
  | first :: rest => strictSortedFrom first rest

def listStartsWith (prefixList remaining : List Char) : Bool :=
  match prefixList with
  | [] => true
  | head :: tail =>
      match remaining with
      | [] => false
      | current :: rest =>
          if head == current then listStartsWith tail rest else false

def stringStartsWith (prefixText text : String) : Bool :=
  listStartsWith prefixText.toList text.toList

def listEndsWith (suffixList remaining : List Char) : Bool :=
  match suffixList with
  | [] => true
  | head :: tail =>
      match remaining with
      | [] => false
      | current :: rest =>
          if head == current then listEndsWith tail rest else false

def stringEndsWith (suffixText text : String) : Bool :=
  listEndsWith suffixText.toList.reverse text.toList.reverse

def nondecreasingFrom (previous : String) (remaining : List String) : Bool :=
  match remaining with
  | [] => true
  | current :: tail =>
      if previous <= current then nondecreasingFrom current tail else false

def isNondecreasing (items : List String) : Bool :=
  match items with
  | [] => true
  | first :: rest => nondecreasingFrom first rest

def allNonEmpty (items : List String) : Bool :=
  items.all (fun item => item != "")

def isSortedNonEmptyUnique (items : List String) : Bool :=
  !items.isEmpty && allNonEmpty items && isStrictSorted items

def isSortedStringsAllowEmpty (items : List String) : Bool :=
  allNonEmpty items && isNondecreasing items

mutual
  def insertPairString (item : String) (items : List String) : List String :=
    match items with
    | [] => [item]
    | head :: tail =>
        if item < head then item :: head :: tail else head :: insertPairString item tail

  def sortStringsInsert (items : List String) : List String :=
    match items with
    | [] => []
    | head :: tail => insertPairString head (sortStringsInsert tail)
end

def sortUniqueNonEmpty (items : List String) : List String :=
  let nonEmpty := items.filter (fun item => item != "")
  let sortedItems := sortStringsInsert nonEmpty
  let rec dedupe (remaining : List String) (acc : List String) : List String :=
    match remaining with
    | [] => acc.reverse
    | head :: tail =>
        match acc with
        | [] => dedupe tail [head]
        | previous :: _ => if previous == head then dedupe tail acc else dedupe tail (head :: acc)
  dedupe sortedItems []

def keysSetEqual (entries : List (String × JValue)) (expected : List String) : Bool :=
  sortStringsInsert (listKeys entries) == sortStringsInsert expected

def fieldKeysExact (entries : List (String × JValue)) (expected : List String) : Bool :=
  keysSetEqual entries expected

def entriesOf (value : JValue) : Option (List (String × JValue)) :=
  match value with
  | JValue.object entries => some entries
  | _ => none

def keysOf (value : JValue) : Option (List String) :=
  match entriesOf value with
  | none => none
  | some entries => some (listKeys entries)

def asStringValue : JValue → Option String
  | JValue.string text => some text
  | _ => none

def asBoolValue : JValue → Option Bool
  | JValue.bool flag => some flag
  | _ => none

def asIntValue : JValue → Option Int
  | JValue.int number => some number
  | _ => none

def asArrayValue : JValue → Option (List JValue)
  | JValue.array items => some items
  | _ => none

def asStringList (value : JValue) : Option (List String) :=
  match asArrayValue value with
  | none => none
  | some items =>
      let rec gather (remaining : List JValue) (acc : List String) : Option (List String) :=
        match remaining with
        | [] => some acc.reverse
        | head :: tail =>
            match asStringValue head with
            | none => none
            | some text => gather tail (text :: acc)
      gather items []

def isScalarJ : JValue → Bool
  | JValue.string _ => true
  | JValue.bool _ => true
  | JValue.int _ => true
  | _ => false

def hexLower (character : Char) : Bool :=
  let code := character.toNat
  (code >= 48 && code <= 57) || (code >= 97 && code <= 102)

def isHex64 (value : String) : Bool :=
  value.length == 64 && value.toList.all hexLower

def hexValue (character : Char) : Option Nat :=
  let code := character.toNat
  if code >= 48 && code <= 57 then some (code - 48)
  else if code >= 97 && code <= 102 then some (code - 87)
  else if code >= 65 && code <= 70 then some (code - 55)
  else none

def parseHexQuad (characters : List Char) : Option (Nat × List Char) :=
  match characters with
  | first :: second :: third :: fourth :: rest =>
      match hexValue first, hexValue second, hexValue third, hexValue fourth with
      | some firstValue, some secondValue, some thirdValue, some fourthValue =>
          some (firstValue * 4096 + secondValue * 256 + thirdValue * 16 + fourthValue, rest)
      | _, _, _, _ => none
  | _ => none

def skipJsonWhitespace : List Char → List Char
  | [] => []
  | character :: rest =>
      if character == ' ' || character == '\t' || character == '\n' || character == '\r' then
        skipJsonWhitespace rest
      else character :: rest

def consumeString (fuel : Nat) (remaining : List Char) (acc : List Char) : Option (String × List Char) :=
  match fuel with
  | 0 => none
  | fuelNext + 1 =>
      match remaining with
      | [] => none
      | '"' :: tail => some (String.ofList acc.reverse, tail)
      | '\\' :: tail =>
          match tail with
          | [] => none
          | escape :: tail2 =>
              match escape with
              | '"' => consumeString fuelNext tail2 ('"' :: acc)
              | '\\' => consumeString fuelNext tail2 ('\\' :: acc)
              | '/' => consumeString fuelNext tail2 ('/' :: acc)
              | 'b' => consumeString fuelNext tail2 (Char.ofNat 8 :: acc)
              | 'f' => consumeString fuelNext tail2 (Char.ofNat 12 :: acc)
              | 'n' => consumeString fuelNext tail2 (Char.ofNat 10 :: acc)
              | 'r' => consumeString fuelNext tail2 (Char.ofNat 13 :: acc)
              | 't' => consumeString fuelNext tail2 (Char.ofNat 9 :: acc)
              | 'u' =>
                  match parseHexQuad tail2 with
                  | none => none
                  | some (code, tail3) =>
                      if code >= 0xd800 && code <= 0xdbff then
                        match tail3 with
                        | '\\' :: 'u' :: tail4 =>
                            match parseHexQuad tail4 with
                            | none => none
                            | some (lowCode, tail5) =>
                                if lowCode >= 0xdc00 && lowCode <= 0xdfff then
                                  let combined := 0x10000 + (code - 0xd800) * 0x400 + (lowCode - 0xdc00)
                                  consumeString fuelNext tail5 (Char.ofNat combined :: acc)
                                else none
                        | _ => none
                      else if code >= 0xdc00 && code <= 0xdfff then none
                      else consumeString fuelNext tail3 (Char.ofNat code :: acc)
              | _ => none
      | character :: tail =>
          if character.toNat < 0x20 then none
          else consumeString fuelNext tail (character :: acc)
termination_by fuel
decreasing_by all_goals exact Nat.lt_succ_self _


def parseJsonStringFuel (fuel : Nat) (characters : List Char) : Option (String × List Char) :=
  match fuel with
  | 0 => none
  | fuelNext + 1 =>
      match characters with
      | '"' :: rest => consumeString fuelNext rest []
      | _ => none


def parseJsonNumber (characters : List Char) : Option (Int × List Char) :=
  let withSign :=
    match characters with
    | '-' :: rest => (true, rest)
    | _ => (false, characters)
  match withSign with
  | (negative, rest) =>
      match rest with
      | '0' :: tail =>
          match tail with
          | next :: _ =>
              if (next >= '0' && next <= '9') || next == '.' || next == 'e' || next == 'E' then none
              else some (0, tail)
          | [] => some (0, [])
      | first :: tail =>
          if first >= '1' && first <= '9' then
            let rec digits (remaining : List Char) (value : Nat) : Nat × List Char :=
              match remaining with
              | current :: rest =>
                  if current >= '0' && current <= '9' then
                    digits rest (value * 10 + (current.toNat - 48))
                  else (value, remaining)
              | [] => (value, [])
            let (magnitude, remaining) := digits tail (first.toNat - 48)
            if magnitude > 9007199254740991 then none
            else
              match remaining with
              | next :: _ =>
                  if next == '.' || next == 'e' || next == 'E' then none
                  else some ((if negative then -Int.ofNat magnitude else Int.ofNat magnitude), remaining)
              | [] => some ((if negative then -Int.ofNat magnitude else Int.ofNat magnitude), [])
          else none
      | [] => none

mutual
  def parseJsonValueFuel (fuel : Nat) (characters : List Char) : Option (JValue × List Char) :=
    match fuel with
    | 0 => none
    | fuelNext + 1 =>
        let trimmed := skipJsonWhitespace characters
        match trimmed with
        | [] => none
        | character :: rest =>
            if character == '"' then
              match parseJsonStringFuel fuelNext trimmed with
              | none => none
              | some (text, remaining) => some (JValue.string text, remaining)
            else if character == '-' then
              match parseJsonNumber trimmed with
              | none => none
              | some (number, remaining) => some (JValue.int number, remaining)
            else if character >= '0' && character <= '9' then
              match parseJsonNumber trimmed with
              | none => none
              | some (number, remaining) => some (JValue.int number, remaining)
            else if character == 't' then
              match rest with
              | 'r' :: 'u' :: 'e' :: tail => some (JValue.bool true, tail)
              | _ => none
            else if character == 'f' then
              match rest with
              | 'a' :: 'l' :: 's' :: 'e' :: tail => some (JValue.bool false, tail)
              | _ => none
            else if character == 'n' then
              match rest with
              | 'u' :: 'l' :: 'l' :: tail => some (JValue.null, tail)
              | _ => none
            else if character == '[' then
              parseJsonArrayFuel fuelNext rest []
            else if character == '{' then
              parseJsonObjectFuel fuelNext rest []
            else none
  termination_by fuel
  decreasing_by all_goals exact Nat.lt_succ_self _

  def parseJsonArrayFuel (fuel : Nat) (remaining : List Char) (acc : List JValue) : Option (JValue × List Char) :=
    match fuel with
    | 0 => none
    | fuelNext + 1 =>
        let next := skipJsonWhitespace remaining
        match next with
        | ']' :: tail => some (JValue.array acc.reverse, tail)
        | _ =>
            match parseJsonValueFuel fuelNext next with
            | none => none
            | some (value, afterValue) =>
                let separator := skipJsonWhitespace afterValue
                match separator with
                | ',' :: tail =>
                    match skipJsonWhitespace tail with
                    | ']' :: _ => none
                    | _ => parseJsonArrayFuel fuelNext tail (value :: acc)
                | ']' :: tail => some (JValue.array (value :: acc).reverse, tail)
                | _ => none
  termination_by fuel
  decreasing_by all_goals exact Nat.lt_succ_self _

  def parseJsonObjectFuel (fuel : Nat) (remaining : List Char) (acc : List (String × JValue)) : Option (JValue × List Char) :=
    match fuel with
    | 0 => none
    | fuelNext + 1 =>
        let next := skipJsonWhitespace remaining
        match next with
        | '}' :: tail => some (JValue.object acc.reverse, tail)
        | _ =>
            match parseJsonStringFuel fuelNext next with
            | none => none
            | some (key, afterKey) =>
                let colon := skipJsonWhitespace afterKey
                match colon with
                | ':' :: afterColon =>
                    match parseJsonValueFuel fuelNext afterColon with
                    | none => none
                    | some (value, afterValue) =>
                        if acc.any (fun entry => entry.1 == key) then none
                        else
                          let separator := skipJsonWhitespace afterValue
                          match separator with
                          | ',' :: tail =>
                              match skipJsonWhitespace tail with
                              | '}' :: _ => none
                              | _ => parseJsonObjectFuel fuelNext tail ((key, value) :: acc)
                          | '}' :: tail => some (JValue.object ((key, value) :: acc).reverse, tail)
                          | _ => none
                | _ => none
  termination_by fuel
  decreasing_by all_goals exact Nat.lt_succ_self _
end

def parseStrictJson (text : String) : Option JValue :=
  let fuel := text.length * 8 + 1024
  match parseJsonValueFuel fuel text.toList with
  | none => none
  | some (value, rest) =>
      if (skipJsonWhitespace rest).isEmpty then some value else none

def parseStrictJsonC (text : String) : Option CJson :=
  match parseStrictJson text with
  | none => none
  | some value => some (toCanonicalValue value)

end JoernGuardrails
