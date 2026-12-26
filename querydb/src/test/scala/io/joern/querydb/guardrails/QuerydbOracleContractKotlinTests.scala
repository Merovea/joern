package io.joern.querydb.guardrails

import io.joern.kotlin2cpg.testfixtures.KotlinCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

class QuerydbOracleContractKotlinTests extends KotlinCode2CpgFixture(withOssDataflow = true, withDefaultJars = true) {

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

  "querydb oracle android/Misconfigurations" in { verifyScanner("android/Misconfigurations") }
  "querydb oracle android/RootDetection" in { verifyScanner("android/RootDetection") }
  "querydb oracle android/UnprotectedAppParts" in { verifyScanner("android/UnprotectedAppParts") }
  "querydb oracle android/UnsafeReflection" in { verifyScanner("android/UnsafeReflection") }
  "querydb oracle kotlin/NetworkCommunication" in { verifyScanner("kotlin/NetworkCommunication") }
  "querydb oracle kotlin/NetworkProtocols" in { verifyScanner("kotlin/NetworkProtocols") }
  "querydb oracle kotlin/PathTraversals" in { verifyScanner("kotlin/PathTraversals") }
}
