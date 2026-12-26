public class Servlet {
  public void doGet(javax.servlet.http.HttpServletRequest request, javax.servlet.http.HttpServletResponse response) throws java.io.IOException {
    String name = request.getParameter("name");
    java.io.PrintWriter writer = response.getWriter();
    writer.println(name);
  }
}
