int insecure_gets() {
  char str[16];
  gets(str);
  printf("%s", str);
  return 0;
}

int insecure_printf() {
  printf(argv[1], 4242);
  return 0;
}

int insecure_sprintf() {
  char buffer[64];
  sprintf(buffer, argv[2], 4242);
  return 0;
}

int insecure_scanf() {
  char name[12];
  scanf("%s", name);
  return 0;
}

void insecure_strcat(char *dest, char *src) {
  strcat(dest, src);
}

int insecure_strncat() {
  char buf[64];
  strncat(buf, another_buffer, 64 - strlen(buf));
  return 0;
}

void insecure_strcpy(char *dest, char *src) {
  strcpy(dest, src);
}

int insecure_strncpy() {
  char buf[64];
  strncpy(buf, default_value, 64);
  return 0;
}

int insecure_strtok() {
  char *token;
  char *path = getenv("PATH");
  token = strtok(path, ":");
  return 0;
}

int insecure_getwd() {
  char dir[12];
  getwd(dir);
  return 0;
}
