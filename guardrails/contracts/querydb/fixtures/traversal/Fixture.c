int legacy_gets(char *buffer) {
  gets(buffer);
  return 0;
}

int safe_fgets(char *buffer, char *stream) {
  fgets(buffer, 16, stream);
  return 0;
}

int formatted_printf(char *buffer) {
  printf("%s", buffer);
  return 0;
}

int controlled_printf(char *format) {
  printf(format, 1);
  return 0;
}

int five_params(int p1, int p2, int p3, int p4, int p5) {
  return 0;
}

void void_function(void) {
  return;
}

int cfg_function(int value) {
  int next = value + 1;
  return next;
}

void dataflow_function(char *buffer) {
  gets(buffer);
  printf("%s", buffer);
}
