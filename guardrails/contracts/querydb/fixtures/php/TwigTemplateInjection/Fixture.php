<?php
class Twig {
  public static function createTemplate($template) {
    return $template;
  }
}
$name = $_REQUEST["name"];
Twig::createTemplate($name);
