<?php
$input = $_GET["password"];
$hash = hash('md5', $input);
if ($hash == "0e1234") {
}
