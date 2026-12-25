package io.joern.scanners.java

import io.joern.console.scan.*
import io.joern.suites.JavaQueryTestSuite
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes
import io.shiftleft.semanticcpg.language.*

class CertificateChecksTests extends JavaQueryTestSuite(CertificateChecks) {

  private def evidence(testCpg: Cpg): List[String] = {
    val query = queryBundle.certChecks()
    query(testCpg)
      .flatMap(_.evidence)
      .collect { case ret: nodes.Return => ret.method.name }
      .toList
  }

  "the `ineffective-certificate-check` query" when {
    "flags a trust manager method that returns unconditionally" in {
      val testCpg = code("""
          |class AlwaysTrust {
          |  public void checkServerTrusted(java.security.cert.X509Certificate[] chain, java.lang.String authType, javax.net.ssl.SSLEngine engine) {
          |    return;
          |  }
          |}
          |""".stripMargin)
      evidence(testCpg) shouldBe List("checkServerTrusted")
    }

    "ignores a trust manager method that returns only inside a branch" in {
      val testCpg = code("""
          |class BranchingTrust {
          |  public void checkClientTrusted(java.security.cert.X509Certificate[] chain, java.lang.String authType, javax.net.ssl.SSLEngine engine) {
          |    if (engine != null) {
          |      return;
          |    }
          |  }
          |}
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }

    "ignores a hostname verifier that returns false" in {
      val testCpg = code("""
          |class FalseVerifier {
          |  public boolean verify(java.lang.String hostname, javax.net.ssl.SSLSession session) {
          |    return false;
          |  }
          |}
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }
  }
}
