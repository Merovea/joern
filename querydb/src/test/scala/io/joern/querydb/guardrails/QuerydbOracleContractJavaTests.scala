package io.joern.querydb.guardrails

import io.joern.javasrc2cpg.testfixtures.JavaSrcCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

class QuerydbOracleContractJavaTests extends JavaSrcCode2CpgFixture(withOssDataflow = true) {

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

  "querydb oracle android/ArbitraryFileWrites" in { verifyScanner("android/ArbitraryFileWrites") }
  "querydb oracle android/ExternalStorage" in { verifyScanner("android/ExternalStorage") }
  "querydb oracle android/Intents" in { verifyScanner("android/Intents") }
  "querydb oracle android/JavaScriptInterface" in { verifyScanner("android/JavaScriptInterface") }
  "querydb oracle java/CertificateChecks" in { verifyScanner("java/CertificateChecks") }
  "querydb oracle java/CrossSiteScripting" in { verifyScanner("java/CrossSiteScripting") }
  "querydb oracle java/CryptographyMisuse" in { verifyScanner("java/CryptographyMisuse") }
  "querydb oracle java/DangerousFunctions" in { verifyScanner("java/DangerousFunctions") }
  "querydb oracle java/SQLInjection" in { verifyScanner("java/SQLInjection") }
  "querydb oracle java/SpringExpressionLanguageInjection" in { verifyScanner("java/SpringExpressionLanguageInjection") }
}
