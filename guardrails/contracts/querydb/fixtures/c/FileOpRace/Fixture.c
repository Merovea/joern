void insecure_race(char *path) {
  chmod(path, 0);
  rename(path, "new/path");
}
