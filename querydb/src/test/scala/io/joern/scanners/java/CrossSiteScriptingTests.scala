package io.joern.scanners.java

import io.joern.javasrc2cpg.testfixtures.JavaSrcTestCpg
import io.joern.suites.JavaQueryTestSuite

class CrossSiteScriptingTests extends JavaQueryTestSuite(CrossSiteScripting) {

  private val requestStub =
    """package javax.servlet.http;
      |public interface HttpServletRequest {
      |  String getParameter(String name);
      |}
      |""".stripMargin

  private val responseStub =
    """package javax.servlet.http;
      |public interface HttpServletResponse {
      |  java.io.PrintWriter getWriter();
      |}
      |""".stripMargin

  private def servletCpg(methodBody: String): JavaSrcTestCpg =
    code(requestStub, "javax/servlet/http/HttpServletRequest.java")
      .moreCode(responseStub, "javax/servlet/http/HttpServletResponse.java")
      .moreCode(
        s"""public class Servlet {
           |  public void doGet(javax.servlet.http.HttpServletRequest request, javax.servlet.http.HttpServletResponse response) throws java.io.IOException {
           |$methodBody
           |  }
           |}
           |""".stripMargin,
        "Servlet.java"
      )

  "the `xss-servlet` query" when {
    "flags a servlet writing a request parameter to the response writer" in {
      val testCpg = servletCpg("""    String name = request.getParameter("name");
          |    java.io.PrintWriter writer = response.getWriter();
          |    writer.println(name);""".stripMargin)
      findMatchingCalls(testCpg, queryBundle.xssServlet()) shouldBe List("writer.println(name)")
    }

    "ignores a sink writer that is not obtained from the response" in {
      val testCpg = servletCpg("""    String name = request.getParameter("name");
          |    java.io.PrintWriter safeWriter = response.getWriter();
          |    java.io.PrintWriter writer = new java.io.PrintWriter();
          |    writer.println(name);""".stripMargin)
      findMatchingCalls(testCpg, queryBundle.xssServlet()) shouldBe List()
    }

    "ignores a response writer receiving a constant string" in {
      val testCpg = servletCpg("""    String name = "safe";
          |    java.io.PrintWriter writer = response.getWriter();
          |    writer.println(name);""".stripMargin)
      findMatchingCalls(testCpg, queryBundle.xssServlet()) shouldBe List()
    }
  }
}
