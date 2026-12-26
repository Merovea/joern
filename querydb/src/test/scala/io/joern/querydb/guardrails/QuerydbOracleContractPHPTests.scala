package io.joern.querydb.guardrails

import io.joern.php2cpg.testfixtures.PhpCode2CpgFixture
import io.shiftleft.codepropertygraph.generated.Cpg

class QuerydbOracleContractPHPTests extends PhpCode2CpgFixture(runOssDataflow = true) {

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

  "querydb oracle php/MagicHash" in { verifyScanner("php/MagicHash") }
  "querydb oracle php/PhpJoern" in { verifyScanner("php/PhpJoern") }
  "querydb oracle php/SQLInjection" in { verifyScanner("php/SQLInjection") }
  "querydb oracle php/ShellExec" in { verifyScanner("php/ShellExec") }
  "querydb oracle php/TwigTemplateInjection" in { verifyScanner("php/TwigTemplateInjection") }
}
