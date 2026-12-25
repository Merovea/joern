package io.joern.scanners.java

import io.joern.suites.JavaQueryTestSuite

class DangerousFunctionsTests extends JavaQueryTestSuite(DangerousFunctions) {

  "the `call-to-exec` query" when {
    "flags a call to java.lang.Runtime.exec" in {
      val testCpg = code("""
          |class ExecCaller {
          |  public void run() throws Exception {
          |    java.lang.Runtime.getRuntime().exec("ls");
          |  }
          |}
          |""".stripMargin)
      findMatchingCalls(testCpg, queryBundle.execUsed()) shouldBe List("java.lang.Runtime.getRuntime().exec(\"ls\")")
    }

    "ignores a ProcessBuilder.start call" in {
      val testCpg = code("""
          |class ProcessCaller {
          |  public void run() throws Exception {
          |    new ProcessBuilder("ls").start();
          |  }
          |}
          |""".stripMargin)
      findMatchingCalls(testCpg, queryBundle.execUsed()) shouldBe List()
    }

    "ignores a different java.lang.Runtime method" in {
      val testCpg = code("""
          |class CpuCaller {
          |  public void run() {
          |    java.lang.Runtime.getRuntime().availableProcessors();
          |  }
          |}
          |""".stripMargin)
      findMatchingCalls(testCpg, queryBundle.execUsed()) shouldBe List()
    }
  }
}
