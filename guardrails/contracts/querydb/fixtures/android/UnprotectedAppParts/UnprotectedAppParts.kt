fun matchingExample1() {
    val forwardIntent = intent.getParcelableExtra<Intent>("very_forward_of_you")
    startActivity(forwardIntent)
}
