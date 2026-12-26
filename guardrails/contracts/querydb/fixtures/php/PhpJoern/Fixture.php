<?php
$inputSqli = $_GET["username"];
$query = "SELECT * FROM users WHERE name = '$inputSqli'";
$result = mysql_query($query);
$command = $_GET["cmd"];
system($command);
$code = $_GET["code"];
eval($code);
$filename = $_GET["file_name"];
move_uploaded_file("tmp_file", "/uploads/" . $filename);
$userInput = $_GET["input"];
echo $userInput;
