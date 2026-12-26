int bad() {
  char *ptr = malloc(asize);
  strncpy(ptr, src, asize);
  return 0;
}
