package io.joern.querydb.guardrails

import io.joern.c2cpg.testfixtures.DataFlowCodeToCpgSuite
import io.shiftleft.codepropertygraph.generated.Cpg

class QuerydbOracleTraversalTests extends DataFlowCodeToCpgSuite {

  private def buildCpg(): Cpg = {
    val fixture = QuerydbOracleSupport.traversalFixture()
    code(fixture._2, QuerydbOracleSupport.fixtureFilename(fixture._1))
  }

  private def verifyCase(caseId: String): Unit = {
    QuerydbOracleSupport.verifyTraversalCase(caseId, buildCpg())
  }

  "querydb traversal call-argument-codes" in { verifyCase("call-argument-codes") }
  "querydb traversal call-argument-non-literal" in { verifyCase("call-argument-non-literal") }
  "querydb traversal cfg-next-codes" in { verifyCase("cfg-next-codes") }
  "querydb traversal method-internal-parameter-threshold" in { verifyCase("method-internal-parameter-threshold") }
  "querydb traversal method-regex-call-codes" in { verifyCase("method-regex-call-codes") }
  "querydb traversal method-regex-enclosing-method-names" in { verifyCase("method-regex-enclosing-method-names") }
  "querydb traversal method-return-eval-type" in { verifyCase("method-return-eval-type") }
  "querydb traversal reachable-by-call-codes" in { verifyCase("reachable-by-call-codes") }
}
