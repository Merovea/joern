#include <stdio.h>
#include <string.h>
#include <stdlib.h>

int main(int argc, char *argv[]) {
  const char *inEnv = getenv("BUF2IN");
  if (inEnv == NULL) {
    printf("missing");
    return -1;
  }
  char buffer[6];
  strcpy(buffer, inEnv);
  printf("%s", buffer);
  return 0;
}
