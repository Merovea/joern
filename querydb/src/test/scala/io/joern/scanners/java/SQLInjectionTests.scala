package io.joern.scanners.java

import io.joern.console.scan.*
import io.joern.suites.JavaQueryTestSuite
import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.codepropertygraph.generated.nodes
import io.shiftleft.semanticcpg.language.*

class SQLInjectionTests extends JavaQueryTestSuite(SQLInjection) {

  private val modelAndViewStub =
    """package org.springframework.web.servlet;
      |public class ModelAndView {
      |  public ModelAndView() {}
      |}
      |""".stripMargin

  private def controllerCpg(handle: String): Cpg =
    code(modelAndViewStub, "org/springframework/web/servlet/ModelAndView.java")
      .moreCode(
        s"""import org.springframework.web.servlet.ModelAndView;
           |public class Controller {
           |$handle
           |  private String query(String statement) {
           |    return statement;
           |  }
           |}
           |""".stripMargin,
        "Controller.java"
      )

  private def evidence(testCpg: Cpg): List[(String, Int)] = {
    val query = queryBundle.sqlInjection()
    query(testCpg)
      .flatMap(_.evidence)
      .collect { case parameter: nodes.MethodParameterIn => (parameter.method.name, parameter.order) }
      .toList
  }

  "the `sql-injection` query" when {
    "flags a parameter of a ModelAndView handler reaching a query method" in {
      val testCpg = controllerCpg("""  public ModelAndView handle(String userInput) {
          |    String sql = "select " + userInput;
          |    query(sql);
          |    return null;
          |  }""".stripMargin)
      evidence(testCpg) shouldBe List(("handle", 1))
    }

    "ignores a handler that does not return ModelAndView" in {
      val testCpg = controllerCpg("""  public String handle(String userInput) {
          |    String sql = "select " + userInput;
          |    query(sql);
          |    return null;
          |  }""".stripMargin)
      evidence(testCpg) shouldBe List()
    }

    "ignores a query argument that does not depend on the request parameter" in {
      val testCpg = controllerCpg("""  public ModelAndView handle(String userInput) {
          |    String sql = "select 1";
          |    query(sql);
          |    return null;
          |  }""".stripMargin)
      evidence(testCpg) shouldBe List()
    }
  }
}
