class GuardrailFlow {
  void sink(int value) {}

  int run() {
    int source = 1;
    int value = source;
    sink(value);
    return value;
  }
}
