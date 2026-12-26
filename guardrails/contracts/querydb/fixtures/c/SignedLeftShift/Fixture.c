void bad1(int val) {
  val <<= 24;
}

void bad2(int val) {
  255 << val;
}

void bad3(int val) {
  val << val;
}

void bad4(signed long val) {
  val << val;
}
