package io.joern.querydb.guardrails

import io.joern.c2cpg.testfixtures.DataFlowCodeToCpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

class QuerydbOracleContractCTests extends DataFlowCodeToCpgSuite {

  private def buildCpg(scannerId: String): Cpg = {
    val files   = QuerydbOracleSupport.fixtureFiles(scannerId)
    val first   = files.head
    val initial = code(first._2, QuerydbOracleSupport.fixtureFilename(first._1))
    files.tail.foldLeft(initial) { (current, entry) =>
      current.moreCode(entry._2, QuerydbOracleSupport.fixtureFilename(entry._1))
    }
  }

  private def verifyScanner(scannerId: String): Unit = {
    QuerydbOracleSupport.verify(scannerId, buildCpg(scannerId))
  }

  "querydb oracle c/CopyLoops" in { verifyScanner("c/CopyLoops") }
  "querydb oracle c/CredentialDrop" in { verifyScanner("c/CredentialDrop") }
  "querydb oracle c/DangerousFunctions" in { verifyScanner("c/DangerousFunctions") }
  "querydb oracle c/FileOpRace" in { verifyScanner("c/FileOpRace") }
  "querydb oracle c/HeapBasedOverflow" in { verifyScanner("c/HeapBasedOverflow") }
  "querydb oracle c/IntegerTruncations" in { verifyScanner("c/IntegerTruncations") }
  "querydb oracle c/Metrics" in { verifyScanner("c/Metrics") }
  "querydb oracle c/MissingLengthCheck" in { verifyScanner("c/MissingLengthCheck") }
  "querydb oracle c/NullTermination" in { verifyScanner("c/NullTermination") }
  "querydb oracle c/RetvalChecks" in { verifyScanner("c/RetvalChecks") }
  "querydb oracle c/SignedLeftShift" in { verifyScanner("c/SignedLeftShift") }
  "querydb oracle c/SocketApi" in { verifyScanner("c/SocketApi") }
  "querydb oracle c/UseAfterFree" in { verifyScanner("c/UseAfterFree") }
  "querydb oracle ghidra/DangerousFunctions" in { verifyScanner("ghidra/DangerousFunctions") }
  "querydb oracle ghidra/UserInputIntoDangerousFunctions" in { verifyScanner("ghidra/UserInputIntoDangerousFunctions") }
}
