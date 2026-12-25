package io.joern.scanners.php

import io.joern.console.scan.*
import io.joern.suites.PHPQueryTestSuite
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes
import io.shiftleft.semanticcpg.language.*

class ShellExecTests extends PHPQueryTestSuite(ShellExec) {

  private def evidence(testCpg: Cpg): List[String] = {
    val query = queryBundle.shellExec()
    query(testCpg)
      .flatMap(_.evidence)
      .collect { case call: nodes.Call => call.code }
      .toList
  }

  "the `shell-exec` query" when {
    "flags request input passed to shell_exec" in {
      val testCpg = code("""<?php
          |$cmd = $_GET["cmd"];
          |shell_exec($cmd);
          |""".stripMargin)
      evidence(testCpg) shouldBe List("$_GET[\"cmd\"]")
    }

    "ignores request input passed to a different command function" in {
      val testCpg = code("""<?php
          |$cmd = $_GET["cmd"];
          |system($cmd);
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }

    "ignores constant input passed to shell_exec" in {
      val testCpg = code("""<?php
          |$cmd = "ls";
          |shell_exec($cmd);
          |""".stripMargin)
      evidence(testCpg) shouldBe List()
    }
  }
}
